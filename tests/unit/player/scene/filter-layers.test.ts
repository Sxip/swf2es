// A filtered object's output under its own mask (FilterLayers.keptOutput), frame after frame
// without a renderer: composited again while the mask clips what it clipped, wherever the two
// stand, and made anew whenever what the mask clips could differ.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Matrix } from "../../../../packages/format/dist/index.js";
import {
  CONTENT,
  Container,
  type DisplayObject,
  ShapeObject,
  TRANSFORM,
} from "../../../../packages/player/dist/display/display.js";
import { filterDefaults } from "../../../../packages/player/dist/display/filters.js";
import { FilterLayers } from "../../../../packages/player/dist/scene/filter-layers.js";
import { planFilters } from "../../../../packages/player/dist/scene/filters.js";
import { Paints } from "../../../../packages/player/dist/scene/paints.js";
import {
  filteredRect,
  Geometries,
  Keeps,
  NO_WHOLE,
  type SceneList,
  Textures,
} from "../../../../packages/render/dist/index.js";

const TARGET = { width: 800, height: 600, scale: 1, resolution: 1 };

const at = (tx: number, ty: number): Matrix => ({ a: 1, b: 0, c: 0, d: 1, tx, ty });

/** `o`'s 2D matrix on the stage, as the view places a mask (its toStageFlat). */
function onStage(o: DisplayObject): Matrix {
  let m = o.flatPlaced;
  for (let p = o.parent; p; p = p.parent) {
    const q = p.flatPlaced;
    m = {
      a: q.a * m.a + q.c * m.b,
      b: q.b * m.a + q.d * m.b,
      c: q.a * m.c + q.c * m.d,
      d: q.b * m.c + q.d * m.d,
      tx: q.a * m.tx + q.c * m.ty + q.tx,
      ty: q.b * m.tx + q.d * m.ty + q.ty,
    };
  }

  return m;
}

/** What a frame's walk leaves of the flags it read. */
function clean(o: DisplayObject): void {
  o.dirty = 0;
  if (o instanceof Container) {
    o.descendantsDirty = false;
    for (const child of o.children) {
      clean(child);
    }
  }
}

/** A script's move of `o` by x and y (DisplayObject's x and y setters, AVM1's _x and _y). */
function moveBy(o: DisplayObject, dx: number, dy: number): void {
  o.matrix = { ...o.matrix, tx: o.matrix.tx + dx, ty: o.matrix.ty + dy };
  o.invalidate(TRANSFORM, true);
}

/**
 * A filtered sprite on the stage under a script's mask, a shape beside it, and `frame` to draw a
 * frame of them: whether the filters' output kept from before was composited again.
 */
function masked() {
  const textures = new Textures();
  const keeps = new Keeps();
  const layers = new FilterLayers(new Geometries(), textures, keeps, new Paints(textures));
  const stage = new Container();
  const holder = new Container();
  stage.addChildAt(holder, 0);
  const item = new Container();
  item.addChildAt(new ShapeObject(null), 0);
  item.setMatrix(at(100, 100));
  holder.addChildAt(item, 0);
  const mask = new ShapeObject(null);
  mask.setMatrix(at(100, 100));
  holder.addChildAt(mask, 1);
  item.setMask(mask);
  const plan = planFilters([{ ...filterDefaults("glow"), blurX: 8, blurY: 8 }], 1);
  assert.ok(plan);
  const places = new Float64Array(6);
  const scene = {
    areas: new Float64Array(4),
    layers: new Int32Array(4),
    parents: Int32Array.of(-1),
  } as unknown as SceneList;
  const state = { byAlpha: false };
  let frames = 0;
  const frame = (): boolean => {
    const m = onStage(item);
    places.set([m.a, m.b, m.c, m.d, m.tx, m.ty]);
    const mask = item.mask;
    const k = layers.keptOutput(
      item,
      plan,
      "",
      places,
      0,
      TARGET,
      frames,
      0,
      NO_WHOLE,
      mask,
      mask ? onStage(mask) : null,
      state.byAlpha,
    );
    // Composited again, it is drawn this frame, as the view tells the keeps.
    if (k.reused && k.handle) {
      keeps.use(k.handle.id);
    } else {
      scene.areas.set([m.tx - 30, m.ty - 30, m.tx + 30, m.ty + 30]);
      filteredRect(scene.areas, 0, 0, TARGET, scene.layers, 0);
      layers.ranLayer(k, 0);
      layers.noteKept(scene);
    }

    clean(stage);
    keeps.endFrame();
    frames++;
    return k.reused;
  };

  // Made, then kept.
  assert.equal(frame(), false);
  assert.equal(frame(), true);
  return { stage, holder, item, mask, state, frame };
}

test("a mask moved with its filtered object, by itself or by a parent, keeps their output", () => {
  const { holder, item, mask, frame } = masked();
  for (let i = 1; i <= 4; i++) {
    moveBy(item, 3, -2);
    moveBy(mask, 3, -2);
    assert.equal(frame(), true, `moved together by script, frame ${i}`);
  }

  // As a timeline places them, and by fractions of a pixel, once off whole pixels: moved onto a
  // fraction the object's rectangle grows a pixel, which makes it anew, mask or not.
  item.setMatrix(at(140.5, 90.5));
  mask.setMatrix(at(140.5, 90.5));
  frame();
  for (const [x, y] of [
    [141.25, 90.75],
    [139.75, 91.25],
  ]) {
    item.setMatrix(at(x, y));
    mask.setMatrix(at(x, y));
    assert.equal(frame(), true, `placed together at ${x}, ${y}`);
  }

  for (let i = 1; i <= 3; i++) {
    moveBy(holder, -5, 4);
    assert.equal(frame(), true, `moved by their parent, frame ${i}`);
  }
});

test("a mask that may clip otherwise makes the filtered output anew", () => {
  const changes: [string, (r: ReturnType<typeof masked>) => void][] = [
    ["moved alone", (r) => moveBy(r.mask, 2, 0)],
    ["moved alone by a twentieth of a pixel", (r) => moveBy(r.mask, 0, 0.05)],
    [
      "moved by less than the object",
      (r) => {
        moveBy(r.item, 4, 4);
        moveBy(r.mask, 4, 3.95);
      },
    ],
    ["placed elsewhere by a timeline", (r) => r.mask.setMatrix(at(101, 100))],
    ["scaled", (r) => r.mask.setScaleX(1.5)],
    ["turned", (r) => r.mask.setRotation(10)],
    [
      "turned with the object",
      (r) => {
        r.item.setRotation(10);
        r.mask.setRotation(10);
      },
    ],
    ["redrawn", (r) => r.mask.invalidate(CONTENT)],
    [
      "given another colour",
      (r) => {
        r.mask.colorTransform = {
          rMul: 0,
          gMul: 1,
          bMul: 1,
          aMul: 1,
          rAdd: 0,
          gAdd: 0,
          bAdd: 0,
          aAdd: 0,
        };
        r.mask.invalidate(TRANSFORM);
      },
    ],
    [
      "given another alpha, as an alpha mask",
      (r) => {
        r.state.byAlpha = true;
        r.frame();
        r.frame();
        r.mask.colorTransform = {
          rMul: 1,
          gMul: 1,
          bMul: 1,
          aMul: 0.5,
          rAdd: 0,
          gAdd: 0,
          bAdd: 0,
          aAdd: 0,
        };
        r.mask.invalidate(TRANSFORM);
      },
    ],
    [
      "hidden",
      (r) => {
        r.mask.visible = false;
        r.mask.invalidate(TRANSFORM);
      },
    ],
    ["cached as a bitmap", (r) => r.mask.setCachedAsBitmap(true)],
    ["turned to clip by its alpha", (r) => (r.state.byAlpha = true)],
    [
      "turned back to clip by its shape",
      (r) => {
        r.state.byAlpha = true;
        r.frame();
        r.frame();
        r.state.byAlpha = false;
      },
    ],
    ["cleared", (r) => r.item.setMask(null)],
    ["replaced", (r) => r.item.setMask(new ShapeObject(null))],
    [
      "set where there was none",
      (r) => {
        const mask = r.mask;
        r.item.setMask(null);
        r.frame();
        r.frame();
        r.item.setMask(mask);
      },
    ],
    [
      "moved with the object out of 3D",
      (r) => {
        r.mask.enter3D();
        r.frame();
        r.frame();
        moveBy(r.item, 1, 0);
        r.mask.setMatrix(at(101, 100));
      },
    ],
  ];
  for (const [name, change] of changes) {
    const r = masked();
    change(r);
    assert.equal(r.frame(), false, name);
    assert.equal(r.frame(), true, `${name}, then kept`);
  }
});

test("a change in what a mask holds makes the filtered output anew, moved with the object or not", () => {
  const rig = () => {
    const r = masked();
    const mask = new Container();
    const part = new ShapeObject(null);
    mask.addChildAt(part, 0);
    mask.setMatrix(at(100, 100));
    r.holder.addChildAt(mask, 2);
    r.item.setMask(mask);
    assert.equal(r.frame(), false);
    assert.equal(r.frame(), true);
    return { ...r, mask, part };
  };

  const changes: [string, (r: ReturnType<typeof rig>) => void][] = [
    ["a part moved", (r) => moveBy(r.part, 1, 0)],
    ["a part placed by a timeline", (r) => r.part.setMatrix(at(0, 1))],
    ["a part redrawn", (r) => r.part.invalidate(CONTENT)],
    ["a part added", (r) => r.mask.addChildAt(new ShapeObject(null), 1)],
    ["a part removed", (r) => r.mask.removeChild(r.part)],
    [
      "a part given another alpha",
      (r) => {
        r.part.colorTransform = {
          rMul: 1,
          gMul: 1,
          bMul: 1,
          aMul: 0.5,
          rAdd: 0,
          gAdd: 0,
          bAdd: 0,
          aAdd: 0,
        };
        r.part.invalidate(TRANSFORM);
      },
    ],
  ];
  for (const [name, change] of changes) {
    for (const together of [false, true]) {
      const r = rig();
      if (together) {
        moveBy(r.item, 2, 2);
        moveBy(r.mask, 2, 2);
      }

      change(r);
      const label = `${name}${together ? ", moved with the object" : ""}`;
      assert.equal(r.frame(), false, label);
      assert.equal(r.frame(), true, `${label}, then kept`);
    }
  }

  // The whole mask moved with the object, nothing in it changed: kept.
  const r = rig();
  moveBy(r.item, 2, 2);
  moveBy(r.mask, 2, 2);
  assert.equal(r.frame(), true);
});
