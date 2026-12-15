export const FIGURE_BLOCK_TYPES = ['image', 'table'];
// Smaller blocks are icons or logos rather than figures (PDF points)
export const FIGURE_MIN_SIZE = 24;
// Detected boxes can clip the edges of a figure (PDF points)
export const FIGURE_CROP_PADDING = 6;
// A block covering nearly the whole page is most likely mis-detected, and would take over every tap on the page
export const FIGURE_MAX_PAGE_COVERAGE = 0.85;

// Collect figure blocks, including the ones nested in container blocks (e.g. a blockquote or a list)
function getFigureBlocks(blocks, figureBlocks = []) {
	for (let block of blocks) {
		if (FIGURE_BLOCK_TYPES.includes(block?.type)) {
			figureBlocks.push(block);
		}
		// Text nodes have no type
		else if (block?.type && Array.isArray(block.content)) {
			getFigureBlocks(block.content, figureBlocks);
		}
	}
	return figureBlocks;
}

// Bounding rect of the block's rects on the given page, since a block can continue on other pages
function getBlockPageRect(block, pageIndex) {
	let rect = null;
	for (let pageRect of block.anchor?.pageRects ?? []) {
		if (!Array.isArray(pageRect)
				|| pageRect.length !== 5
				|| !pageRect.every(Number.isFinite)
				|| pageRect[0] !== pageIndex) {
			continue;
		}
		let x1 = Math.min(pageRect[1], pageRect[3]);
		let y1 = Math.min(pageRect[2], pageRect[4]);
		let x2 = Math.max(pageRect[1], pageRect[3]);
		let y2 = Math.max(pageRect[2], pageRect[4]);
		rect = rect
			? [Math.min(rect[0], x1), Math.min(rect[1], y1), Math.max(rect[2], x2), Math.max(rect[3], y2)]
			: [x1, y1, x2, y2];
	}
	return rect;
}

function getPageArea(page) {
	let viewRect = page?.viewRect;
	if (!Array.isArray(viewRect) || viewRect.length !== 4 || !viewRect.every(Number.isFinite)) {
		return null;
	}
	let area = (viewRect[2] - viewRect[0]) * (viewRect[3] - viewRect[1]);
	return area > 0 ? area : null;
}

/**
 * Find the figure (an image or a table block) at a point of a PDF page. The
 * smallest block wins when several contain the point.
 *
 * @param {Object} page The page in the SDT catalog
 * @param {Object[]} blocks The top-level SDT blocks of the page
 * @param {number} pageIndex
 * @param {number[]} point [x, y] in PDF page coordinates
 * @returns {{ type: string, pageIndex: number, rect: number[] } | null} `rect` is
 *   the block's rect on the page, grown by FIGURE_CROP_PADDING
 */
export function getFigureAtPoint(page, blocks, pageIndex, point) {
	if (!Array.isArray(blocks) || !Array.isArray(point)) {
		return null;
	}
	let [x, y] = point;
	let pageArea = getPageArea(page);
	let figure = null;
	let figureArea = Infinity;
	for (let block of getFigureBlocks(blocks)) {
		let rect = getBlockPageRect(block, pageIndex);
		if (!rect) {
			continue;
		}
		let width = rect[2] - rect[0];
		let height = rect[3] - rect[1];
		let area = width * height;
		if (width < FIGURE_MIN_SIZE
				|| height < FIGURE_MIN_SIZE
				|| (pageArea && area > pageArea * FIGURE_MAX_PAGE_COVERAGE)
				|| x < rect[0] || x > rect[2]
				|| y < rect[1] || y > rect[3]
				|| area >= figureArea) {
			continue;
		}
		figure = {
			type: block.type,
			pageIndex,
			rect: [
				rect[0] - FIGURE_CROP_PADDING,
				rect[1] - FIGURE_CROP_PADDING,
				rect[2] + FIGURE_CROP_PADDING,
				rect[3] + FIGURE_CROP_PADDING,
			],
		};
		figureArea = area;
	}
	return figure;
}
