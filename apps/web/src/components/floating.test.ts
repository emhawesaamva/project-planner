// OWN-D83: the placement of menus, popovers and tooltips.
import { describe, expect, it } from 'vitest';
import { EDGE, placeFloating } from './floating.ts';

const view = { width: 1000, height: 800 };
const at = (left: number, top: number, width = 60, height = 24) => ({ left, top, right: left + width, bottom: top + height });

describe('OWN-D83 placeFloating', () => {
  it('opens under its control, left edges in line', () => {
    expect(placeFloating(at(100, 100), { width: 150, height: 110 }, view)).toEqual({ left: 100, top: 128, maxHeight: null });
  });
  it('lines up the right edges with `end`', () => {
    expect(placeFloating(at(500, 100), { width: 150, height: 110 }, view, { align: 'end' }).left).toBe(410);
  });
  it('opens above when there is no room below', () => {
    expect(placeFloating(at(100, 740), { width: 150, height: 110 }, view)).toEqual({ left: 100, top: 626, maxHeight: null });
  });
  it('`above` is tried first when asked for, and turns below at the top of the window', () => {
    expect(placeFloating(at(100, 740), { width: 150, height: 110 }, view, { side: 'above' }).top).toBe(626);
    expect(placeFloating(at(100, 40), { width: 150, height: 110 }, view, { side: 'above' }).top).toBe(68);
  });
  it('fits to the pixel, and turns one pixel later', () => {
    const height = 800 - EDGE - 4 - 424;
    expect(placeFloating(at(100, 400), { width: 150, height }, view).top).toBe(428);
    expect(placeFloating(at(100, 400), { width: 150, height: height + 1 }, view).top).toBe(400 - 4 - height - 1);
  });
  it('takes the larger side and scrolls inside when neither has room', () => {
    expect(placeFloating(at(100, 300), { width: 150, height: 900 }, view)).toEqual({ left: 100, top: 328, maxHeight: 464 });
    expect(placeFloating(at(100, 600), { width: 150, height: 900 }, view)).toEqual({ left: 100, top: EDGE, maxHeight: 588 });
  });
  it('never leaves the window sideways', () => {
    expect(placeFloating(at(330, 100), { width: 220, height: 50 }, { width: 390, height: 800 }).left).toBe(162);
    expect(placeFloating(at(10, 100), { width: 220, height: 50 }, { width: 390, height: 800 }, { align: 'end' }).left).toBe(EDGE);
  });
  it('goes off with a control that is scrolled out of the window', () => {
    expect(placeFloating(at(100, -200), { width: 150, height: 110 }, view).top).toBe(-172);
  });
});
