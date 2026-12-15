import assert from 'node:assert/strict';
import test from 'node:test';
import {
	combineBounds,
	getContentFitOffset,
	getContentFitScale,
	getContentFitScrollRange,
	getContentFitStep,
	getInkBounds,
	getSamplePageIndexes,
	isContentFitOffset,
	isContentFitOutgrown,
	isContentFitWidthOnly,
} from '../../src/pdf/content-fit.mjs';

const WIDTH = 400;
const HEIGHT = 520;

// Render a white page with black rectangles given in page fractions
function page(rects, width = WIDTH, height = HEIGHT) {
	let data = new Uint8ClampedArray(width * height * 4).fill(255);
	for (let [x0, y0, x1, y1] of rects) {
		for (let y = Math.round(y0 * height); y < Math.round(y1 * height); y++) {
			for (let x = Math.round(x0 * width); x < Math.round(x1 * width); x++) {
				let index = (y * width + x) * 4;
				data[index] = data[index + 1] = data[index + 2] = 0;
			}
		}
	}
	return { data, width, height };
}

// Lines of body text with small line gaps, as a single-column paper would have
function textBlock(x0, y0, x1, y1, lineHeight = 0.012, lineGap = 0.006) {
	let rects = [];
	for (let y = y0; y + lineHeight <= y1 + 1e-9; y += lineHeight + lineGap) {
		rects.push([x0, y, x1, y + lineHeight]);
	}
	// End the block exactly at y1
	rects.push([x0, y1 - lineHeight, x1, y1]);
	return rects;
}

function assertBounds(actual, expected, tolerance = 0.01) {
	assert.ok(actual, 'expected bounds');
	for (let i = 0; i < 4; i++) {
		assert.ok(
			Math.abs(actual[i] - expected[i]) <= tolerance,
			`edge ${i}: expected ${expected[i]}, got ${actual[i]} (${JSON.stringify(actual)})`
		);
	}
}

test('returns null for a blank page', () => {
	assert.equal(getInkBounds(page([])), null);
});

test('finds the body of a single-column page', () => {
	let bounds = getInkBounds(page(textBlock(0.15, 0.1, 0.85, 0.9)));
	assertBounds(bounds, [0.15, 0.1, 0.85, 0.9]);
});

test('ignores the rotated arXiv identifier in the left margin', () => {
	let bounds = getInkBounds(page([
		// arXiv stamp: tall and narrow, well away from the body
		[0.04, 0.25, 0.07, 0.75],
		...textBlock(0.15, 0.1, 0.85, 0.9),
	]));
	assertBounds(bounds, [0.15, 0.1, 0.85, 0.9]);
});

test('ignores a centered page number and a running header', () => {
	let bounds = getInkBounds(page([
		[0.3, 0.04, 0.7, 0.055],
		...textBlock(0.15, 0.1, 0.85, 0.9),
		[0.48, 0.94, 0.52, 0.955],
	]));
	assertBounds(bounds, [0.15, 0.1, 0.85, 0.9]);
});

test('ignores a running header above a rule close to the body', () => {
	let bounds = getInkBounds(page([
		// Title and rule, as in CoRL papers, with less than the usual gap below
		[0.2, 0.05, 0.8, 0.058],
		[0.15, 0.062, 0.85, 0.064],
		...textBlock(0.15, 0.08, 0.85, 0.9),
	]));
	assertBounds(bounds, [0.15, 0.08, 0.85, 0.9]);
});

test('keeps a table caption above the table rule', () => {
	let bounds = getInkBounds(page([
		[0.2, 0.05, 0.8, 0.058],
		// The table starts right below its top rule
		[0.15, 0.062, 0.85, 0.064],
		...textBlock(0.15, 0.068, 0.85, 0.9),
	]));
	assertBounds(bounds, [0.15, 0.05, 0.85, 0.9]);
});

test('keeps a wide footnote at the bottom of the page', () => {
	let bounds = getInkBounds(page([
		...textBlock(0.15, 0.1, 0.85, 0.85),
		[0.15, 0.9, 0.85, 0.912],
	]));
	assertBounds(bounds, [0.15, 0.1, 0.85, 0.912]);
});

test('keeps both columns of a two-column page', () => {
	let bounds = getInkBounds(page([
		...textBlock(0.08, 0.08, 0.48, 0.92),
		...textBlock(0.52, 0.08, 0.92, 0.92),
	]));
	assertBounds(bounds, [0.08, 0.08, 0.92, 0.92]);
});

test('keeps figures that are wider than the text', () => {
	let bounds = getInkBounds(page([
		...textBlock(0.15, 0.1, 0.85, 0.4),
		[0.1, 0.42, 0.9, 0.6],
		...textBlock(0.15, 0.62, 0.85, 0.9),
	]));
	assertBounds(bounds, [0.1, 0.1, 0.9, 0.9]);
});

test('ignores light anti-aliasing noise', () => {
	let image = page(textBlock(0.15, 0.1, 0.85, 0.9));
	// A single stray gray pixel in the margin
	let index = (10 * WIDTH + 10) * 4;
	image.data[index] = image.data[index + 1] = image.data[index + 2] = 100;
	assertBounds(getInkBounds(image), [0.15, 0.1, 0.85, 0.9]);
});

test('combines page bounds and ignores one outlier per edge', () => {
	let body = [0.15, 0.1, 0.85, 0.9];
	assert.deepEqual(combineBounds([body, null, [0.2, 0.3, 0.8, 0.5]]), body);
	assert.deepEqual(
		combineBounds([body, body, body, body, [0, 0, 1, 1]]),
		body
	);
	assert.equal(combineBounds([null, null]), null);
});

test('samples pages evenly across the document', () => {
	assert.deepEqual(getSamplePageIndexes(3, 8), [0, 1, 2]);
	assert.deepEqual(getSamplePageIndexes(15, 8), [0, 2, 4, 6, 8, 10, 12, 14]);
	assert.deepEqual(getSamplePageIndexes(0, 8), []);
});

test('fits content width, or both dimensions when requested', () => {
	let options = {
		scale: 1,
		pageWidth: 800,
		pageHeight: 1000,
		bounds: [0.1, 0.1, 0.9, 0.9],
		viewportWidth: 800,
		viewportHeight: 800,
	};
	assert.equal(getContentFitScale({ ...options, fitHeight: false }), 1.25);
	assert.equal(getContentFitScale({ ...options, fitHeight: true }), 1);
	// 5% of the smaller side on each edge
	assert.equal(getContentFitScale({ ...options, margin: 0.05, fitHeight: false }), 720 / 640);
	assert.equal(getContentFitScale({ ...options, bounds: [0.5, 0.5, 0.5, 0.5] }), null);
});

test('centers content within the page and constrains the offset', () => {
	assert.equal(getContentFitOffset(0.1, 0.9, 1000, 800), 100);
	assert.equal(getContentFitOffset(0, 0.5, 1000, 800), 0);
	assert.equal(getContentFitOffset(0.6, 1, 1000, 800), 200);
});

test('detects whether the view is still at the fitted offset', () => {
	assert.equal(isContentFitOffset(100, 0.1, 0.9, 1000, 800), true);
	assert.equal(isContentFitOffset(101.5, 0.1, 0.9, 1000, 800), true);
	assert.equal(isContentFitOffset(140, 0.1, 0.9, 1000, 800), false);
	// The page fits in the viewport, so it can't have been panned
	assert.equal(isContentFitOffset(-50, 0.1, 0.9, 700, 800), true);
});

test('fits the width alone when a landscape viewport would shrink a tall page', () => {
	let letter = { scale: 1, pageWidth: 816, pageHeight: 1056, bounds: [0.12, 0.09, 0.88, 0.91] };
	let landscape = { viewportWidth: 1240, viewportHeight: 840 };
	assert.equal(isContentFitWidthOnly({ ...letter, ...landscape }), true);
	assert.equal(isContentFitWidthOnly({ ...letter, ...landscape, margin: 0.08 }), true);
	// The scale the page is currently shown at doesn't matter
	assert.equal(isContentFitWidthOnly({ ...letter, ...landscape, scale: 3 }), true);
	// A square page would still leave a third of the width empty
	assert.equal(isContentFitWidthOnly({ ...letter, ...landscape, pageHeight: 816 }), true);
	// Slides fill most of the width when fitted whole
	let slide = { scale: 1, pageWidth: 960, pageHeight: 720, bounds: [0.05, 0.05, 0.95, 0.95] };
	assert.equal(isContentFitWidthOnly({ ...slide, ...landscape }), false);
	assert.equal(isContentFitWidthOnly({ ...slide, ...landscape, pageHeight: 540 }), false);
	// Portrait and square viewports always fit both dimensions
	assert.equal(isContentFitWidthOnly({ ...letter, viewportWidth: 930, viewportHeight: 1150 }), false);
	assert.equal(isContentFitWidthOnly({ ...letter, viewportWidth: 600, viewportHeight: 1150 }), false);
	assert.equal(isContentFitWidthOnly({ ...letter, viewportWidth: 900, viewportHeight: 900 }), false);
	assert.equal(isContentFitWidthOnly({ ...letter, ...landscape, bounds: [0.5, 0.5, 0.5, 0.5] }), false);
});

test('gets the scroll range that shows the content from start to end', () => {
	assert.deepEqual(getContentFitScrollRange(0.1, 0.9, 2000, 800, 20), { min: 180, max: 1020 });
	assert.deepEqual(getContentFitScrollRange(0.1, 0.9, 2000, 800), { min: 200, max: 1000 });
	// Constrained to the page
	assert.deepEqual(getContentFitScrollRange(0, 1, 2000, 800, 20), { min: 0, max: 1200 });
	// The page fits in the viewport
	assert.deepEqual(getContentFitScrollRange(0.1, 0.9, 700, 800, 20), { min: 0, max: 0 });
	// The content fits in the viewport
	assert.deepEqual(getContentFitScrollRange(0.4, 0.6, 2000, 800), { min: 800, max: 800 });
});

test('steps through the scroll range and reports its ends', () => {
	// 90% of the viewport while more than 95% of it remains
	assert.equal(getContentFitStep(100, 1, 100, 2000, 800), 820);
	assert.equal(getContentFitStep(2000, -1, 100, 2000, 800), 1280);
	assert.equal(getContentFitStep(1239, 1, 100, 2000, 800), 1959);
	// Otherwise straight to the end, so there is no tiny last step
	assert.equal(getContentFitStep(1240, 1, 100, 2000, 800), 2000);
	assert.equal(getContentFitStep(860, -1, 100, 2000, 800), 100);
	assert.equal(getContentFitStep(1997, 1, 100, 2000, 800), 2000);
	// At the end, within the tolerance, or scrolled past it
	assert.equal(getContentFitStep(2000, 1, 100, 2000, 800), null);
	assert.equal(getContentFitStep(1998, 1, 100, 2000, 800), null);
	assert.equal(getContentFitStep(2050, 1, 100, 2000, 800), null);
	assert.equal(getContentFitStep(100, -1, 100, 2000, 800), null);
	assert.equal(getContentFitStep(102, -1, 100, 2000, 800), null);
	assert.equal(getContentFitStep(50, -1, 100, 2000, 800), null);
	// Scrolled past one end, the other direction still steps
	assert.equal(getContentFitStep(50, 1, 100, 2000, 800), 770);
	// The content fits in the viewport
	assert.equal(getContentFitStep(800, 1, 800, 800, 800), null);
	assert.equal(getContentFitStep(800, -1, 800, 800, 800), null);
	assert.equal(getContentFitStep(100, 1, 100, 2000, 0), null);
});

test('detects when the viewport has outgrown a fit', () => {
	let portrait = { width: 930, height: 1150 };
	// A fit of both dimensions is redone when either side grows
	assert.equal(isContentFitOutgrown(portrait, 1240, 840), true);
	assert.equal(isContentFitOutgrown(portrait, 930, 1240), true);
	assert.equal(isContentFitOutgrown(portrait, 930, 1100), false);
	assert.equal(isContentFitOutgrown(portrait, 931, 1151), false);
	assert.equal(isContentFitOutgrown(portrait, 900, 1150), false);

	// A fit of the width alone ignores the bars hiding and showing
	let landscape = { width: 1240, height: 840, widthOnly: true };
	assert.equal(isContentFitOutgrown(landscape, 1240, 930), false);
	assert.equal(isContentFitOutgrown(landscape, 1240, 800), false);
	assert.equal(isContentFitOutgrown(landscape, 1300, 840), true);
	// A sidebar opening
	assert.equal(isContentFitOutgrown(landscape, 910, 840), false);
	// Turned back to portrait
	assert.equal(isContentFitOutgrown(landscape, 930, 1240), true);
	// The bars hiding next to a sidebar that was already open
	let besideSidebar = { ...landscape, seenWidth: 908 };
	assert.equal(isContentFitOutgrown(besideSidebar, 908, 930), false);
	assert.equal(isContentFitOutgrown(besideSidebar, 1240, 930), false);
	assert.equal(isContentFitOutgrown(besideSidebar, 598, 1150), true);

	let portraitWidthOnly = { ...portrait, widthOnly: true };
	assert.equal(isContentFitOutgrown(portraitWidthOnly, 930, 1240), false);
	assert.equal(isContentFitOutgrown(portraitWidthOnly, 930, 700), false);
	assert.equal(isContentFitOutgrown(portraitWidthOnly, 1240, 840), true);
});
