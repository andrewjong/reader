import {
	FIGURE_CROP_PADDING,
	FIGURE_MIN_SIZE,
	getFigureAtPoint,
} from '../../src/pdf/figure-tap.mjs';
import { getPageBlockSpan } from '../../structured-document-text/src/pages.js';

function block(type, ...pageRects) {
	return { type, anchor: { pageRects } };
}

// Looks in the page's top-level blocks, which is what the SDT pack reader returns for a page
function figureAt(structure, pageIndex, point) {
	let span = getPageBlockSpan(structure, pageIndex);
	let blocks = span ? structure.content.slice(span.startIndex, span.endIndexExclusive) : [];
	return getFigureAtPoint(structure.catalog?.pages[pageIndex], blocks, pageIndex, point);
}
import assert from 'node:assert/strict';
import test from 'node:test';


// One page per array of top-level blocks
function createStructure(...pages) {
	let content = [];
	let catalogPages = pages.map((blocks) => {
		let start = content.length;
		content.push(...blocks);
		return { viewRect: [0, 0, 612, 792], contentRange: [[start], [content.length]] };
	});
	return { content, catalog: { pages: catalogPages } };
}

function padded(rect) {
	return [
		rect[0] - FIGURE_CROP_PADDING,
		rect[1] - FIGURE_CROP_PADDING,
		rect[2] + FIGURE_CROP_PADDING,
		rect[3] + FIGURE_CROP_PADDING,
	];
}

test('finds the image or table under a point', () => {
	let structure = createStructure([
		block('paragraph', [0, 50, 600, 550, 700]),
		block('image', [0, 100, 300, 400, 500]),
		block('table', [0, 100, 100, 500, 250]),
	]);
	assert.deepEqual(figureAt(structure, 0, [250, 400]), {
		type: 'image',
		pageIndex: 0,
		rect: padded([100, 300, 400, 500]),
	});
	assert.deepEqual(figureAt(structure, 0, [100, 100]), {
		type: 'table',
		pageIndex: 0,
		rect: padded([100, 100, 500, 250]),
	});
	// A tap position is a zero-size rect
	assert.equal(figureAt(structure, 0, [250, 400, 250, 400]).type, 'image');
});

test('misses points outside figures and blocks of other types', () => {
	let structure = createStructure([
		block('paragraph', [0, 50, 600, 550, 700]),
		block('image', [0, 100, 300, 400, 500]),
	]);
	assert.equal(figureAt(structure, 0, [300, 650]), null);
	assert.equal(figureAt(structure, 0, [99, 400]), null);
	assert.equal(figureAt(structure, 0, [250, 501]), null);
	// The padding widens the crop, not the tap target
	assert.equal(figureAt(structure, 0, [400 + FIGURE_CROP_PADDING, 400]), null);
});

test('only considers blocks on the tapped page', () => {
	let structure = createStructure(
		[block('image', [0, 100, 300, 400, 500])],
		[block('paragraph', [1, 50, 50, 550, 700])],
	);
	assert.equal(figureAt(structure, 1, [250, 400]), null);
	assert.equal(figureAt(structure, 2, [250, 400]), null);
	assert.equal(figureAt({}, 0, [250, 400]), null);
	assert.equal(getFigureAtPoint(undefined, undefined, 0, [250, 400]), null);
});

test('uses the rects of a multi-page block on the tapped page only', () => {
	let table = block(
		'table',
		[0, 100, 100, 500, 300],
		[1, 100, 500, 500, 600],
		[1, 100, 600, 500, 700],
	);
	let structure = createStructure([table]);
	// The block continues on the next page, whose content range starts inside it
	structure.catalog.pages.push({ viewRect: [0, 0, 612, 792], contentRange: [[0, 1], [1]] });

	assert.deepEqual(figureAt(structure, 0, [300, 200]).rect, padded([100, 100, 500, 300]));
	assert.equal(figureAt(structure, 0, [300, 650]), null);
	assert.deepEqual(figureAt(structure, 1, [300, 650]), {
		type: 'table',
		pageIndex: 1,
		rect: padded([100, 500, 500, 700]),
	});
	assert.equal(figureAt(structure, 1, [300, 200]), null);
});

test('finds figures nested in container blocks', () => {
	let structure = createStructure([
		{
			type: 'blockquote',
			anchor: { pageRects: [[0, 50, 50, 550, 700]] },
			content: [
				{ type: 'paragraph', content: [{ text: 'Text' }], anchor: { pageRects: [[0, 50, 600, 550, 700]] } },
				block('image', [0, 100, 300, 400, 500]),
			],
		},
		{
			type: 'list',
			content: [{ type: 'listitem', content: [block('table', [0, 100, 100, 500, 250])] }],
		},
	]);
	assert.equal(figureAt(structure, 0, [250, 400]).type, 'image');
	assert.equal(figureAt(structure, 0, [250, 200]).type, 'table');
	assert.equal(figureAt(structure, 0, [250, 650]), null);
});

test('ignores blocks too small to be figures and invalid rects', () => {
	let size = FIGURE_MIN_SIZE;
	let structure = createStructure([
		block('image', [0, 100, 100, 100 + size - 1, 300]),
		block('image', [0, 300, 100, 500, 100 + size - 1]),
		block('image', [0, 100, 400, 100 + size, 400 + size]),
		block('table', [0, 300, 400, NaN, 600]),
		{ type: 'image' },
	]);
	assert.equal(figureAt(structure, 0, [110, 200]), null);
	assert.equal(figureAt(structure, 0, [400, 110]), null);
	assert.equal(figureAt(structure, 0, [110, 410]).type, 'image');
	assert.equal(figureAt(structure, 0, [400, 500]), null);
});

test('ignores a block covering most of the page', () => {
	let structure = createStructure([block('image', [0, 10, 10, 602, 782])]);
	assert.equal(figureAt(structure, 0, [300, 400]), null);

	// Just under the limit
	structure = createStructure([block('image', [0, 0, 0, 612, 670])]);
	assert.equal(figureAt(structure, 0, [300, 400]).type, 'image');

	// The page size is unknown
	structure = createStructure([block('image', [0, 10, 10, 602, 782])]);
	delete structure.catalog.pages[0].viewRect;
	assert.equal(figureAt(structure, 0, [300, 400]).type, 'image');
});

test('the smallest of the overlapping figures wins', () => {
	let structure = createStructure([
		block('table', [0, 100, 100, 500, 600]),
		block('image', [0, 200, 200, 300, 300]),
		block('image', [0, 150, 150, 400, 400]),
	]);
	assert.deepEqual(figureAt(structure, 0, [250, 250]), {
		type: 'image',
		pageIndex: 0,
		rect: padded([200, 200, 300, 300]),
	});
	assert.deepEqual(figureAt(structure, 0, [350, 350]).rect, padded([150, 150, 400, 400]));
	assert.equal(figureAt(structure, 0, [450, 550]).type, 'table');
});

test('normalizes rect corners and pads the crop rect', () => {
	let structure = createStructure([block('image', [0, 400, 500, 100, 300])]);
	assert.deepEqual(figureAt(structure, 0, [250, 400]).rect, [94, 294, 406, 506]);
});
