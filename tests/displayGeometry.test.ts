import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_MODEL_LIBRARY, defaultParams } from '../src/core/library';
import { buildBundle } from '../src/engines/GeometryEngine';
import { displayGeometry } from '../src/ui/displayGeometry';

test('渲染法线保留硬边和曲面，保持几何、三角面次序及拾取索引', () => {
  for (const spec of ALL_MODEL_LIBRARY) {
    const { mesh } = buildBundle(spec, defaultParams(spec));
    const data = mesh.geometry;
    const before = data.getAttribute('normal').array.slice();
    const surface = displayGeometry(data);
    assert.notEqual(surface,data);
    assert.deepEqual(data.getAttribute('normal').array,before);
    const vertex = surface.getAttribute('position'), normal = surface.getAttribute('normal');
    assert.equal(vertex.count,mesh.triangles.length);
    for(let i = 0; i < vertex.count; i++) {
      const src = mesh.triangles[i]*3;
      assert.equal(vertex.getX(i),mesh.positions[src]);
      assert.equal(vertex.getY(i),mesh.positions[src+1]);
      assert.equal(vertex.getZ(i),mesh.positions[src+2]);
      const x = normal.getX(i), y = normal.getY(i), z = normal.getZ(i);
      assert.ok(Number.isFinite(x+y+z));
      if (spec.id === 'cell-notch') assert.equal(Math.abs(x)+Math.abs(y)+Math.abs(z),1);
      if (spec.id === 'cylinder' && Math.abs(z) < .5) {
        const dot = (vertex.getX(i)*x + vertex.getY(i)*y)/Math.hypot(vertex.getX(i),vertex.getY(i));
        assert.ok(dot>.999 && Math.abs(z)<1e-6);
      }
    }
    surface.dispose();
  }
});
