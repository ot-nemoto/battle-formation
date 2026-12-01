import './style.css';
import { EPS } from '../core/config';
import { add, dist, initialHeading, sub } from '../core/geometry';
import { runBattle } from '../core/simulation';
import type { Frame, MarchStart, MarchWaypoint, Reaction, Side, UnitSetup, UnitType, Vec } from '../core/types';
import { deployRange, validateArmyForMatch } from '../core/validate';
import { getPreset, PRESETS } from '../data/presets';
import { drawArrow, drawBattleAlert, drawBattleRipple, drawUnitRanges, drawField, drawUnit, MARCH_ROUTE_COLOR, ORDER_COLORS, fieldLegend, setupCanvas, TYPE_NAME, unitBodyContains, VIEW, View } from './render';
import { showRules } from './rules';
import {
  configFor, defaultPlan, FIELD_LINE_KEYS, loadFieldLines, loadPlan, saveFieldLines, savePlan,
  type FieldLineVisibility, type PlayerPlan,
} from './state';

const app = document.getElementById('app')!;
const rulesPage = document.createElement('main');
rulesPage.className = 'rules-page';
rulesPage.hidden = true;
app.after(rulesPage);
const RULES_LINK = '<a class="game-rules-link" href="#/rules">仕様・動作の確認</a>';
let plan: PlayerPlan = loadPlan();
const fieldLines = loadFieldLines();
const FIELD_LINE_LABELS: Record<keyof FieldLineVisibility, string> = {
  sight: '索敵範囲',
  movement: '味方の進入制限',
  combat: '戦闘範囲・交戦中',
  route: '進軍の矢印',
  enemyRoute: '敵の進軍矢印',
  ripple: '狼煙の波紋',
};

function fieldLineControls(inBattle = false): string {
  return `<fieldset class="field-line-controls">
    <legend>表示する線</legend>
    ${FIELD_LINE_KEYS.filter((key) => inBattle || (key !== 'ripple' && key !== 'enemyRoute')).map((key) => `<label>
      <input type="checkbox" name="field-line-${key}" ${fieldLines[key] ? 'checked' : ''}>
      ${inBattle && key === 'route' ? '味方の進軍矢印' : FIELD_LINE_LABELS[key]}
    </label>`).join('')}
  </fieldset>`;
}

function bindFieldLineControls(redraw: () => void): void {
  for (const key of FIELD_LINE_KEYS) {
    const input = app.querySelector<HTMLInputElement>(`[name="field-line-${key}"]`);
    input?.addEventListener('change', () => {
      fieldLines[key] = input.checked;
      saveFieldLines(fieldLines);
      redraw();
    });
  }
}

const REACTION_LABEL: Record<Reaction, string> = { advance: '進む', hold: '止まる', retreat: '引く' };
const unitLabel = (unit: UnitSetup, index: number) => `${index + 1} ${TYPE_NAME[unit.type]}`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function orderColor(unitId: string): string {
  const idx = plan.army.units.findIndex((u) => u.id === unitId);
  return ORDER_COLORS[idx % ORDER_COLORS.length];
}

// ============================================================
// 設定画面
// ============================================================
function showSetup(): void {
  const cfg = configFor(plan);
  const view = new View(cfg);
  const selected = new Set<string>();
  let mode: { kind: 'select' } | { kind: 'draw'; unitId: string; placing: boolean } = { kind: 'select' };
  let drag:
    | null
    | { kind: 'move'; last: Vec; route?: UnitSetup }
    | { kind: 'box'; from: Vec; to: Vec; route?: UnitSetup }
    | { kind: 'waypoint'; index: number; offset: Vec; point: Vec }
    | { kind: 'draw'; from: Vec; anchor: Vec; moved: boolean; end?: Vec } = null;
  let deletedRoute: { unit: UnitSetup; path: MarchWaypoint[]; start?: MarchStart } | undefined;
  let activeVertex: number | undefined;
  const setupListeners = new AbortController();
  let errors: string[] = [];

  app.innerHTML = `
    <h1>自動配置戦略ゲーム（試作）— 設定</h1>
    ${RULES_LINK}
    <div class="layout">
      <div class="setup-board" style="width:${view.size}px">
        ${fieldLineControls()}
        <div id="route-editor">
          <canvas id="field"></canvas>
          <div id="route-controls" class="route-controls" role="group" aria-label="進軍経路"></div>
          <p class="hint" id="hint"></p>
        </div>
        <p class="hint">${fieldLegend(cfg)}　色の点と矢印は各部隊の進軍ルート</p>
      </div>
      <div class="panel" id="panel"></div>
    </div>`;
  const canvas = document.getElementById('field') as HTMLCanvasElement;
  const ctx = setupCanvas(canvas, view);
  canvas.style.height = '';
  const panel = document.getElementById('panel')!;
  const routeEditor = document.getElementById('route-editor')!;
  const routeControls = document.getElementById('route-controls')!;
  const hint = document.getElementById('hint')!;
  bindFieldLineControls(draw);

  const unitAt = (p: Vec) =>
    [...plan.army.units].reverse().find((u) => Math.hypot(u.pos.x - p.x, u.pos.y - p.y) <= cfg.unitDiameter / 2);

  const editingUnit = () => {
    if (mode.kind !== 'draw') return undefined;
    const { unitId } = mode;
    return plan.army.units.find((u) => u.id === unitId);
  };

  const routeUnit = () => selected.size === 1 ? plan.army.units.find((u) => selected.has(u.id)) : undefined;

  function selectUnit(unit: UnitSetup): void {
    drag = null;
    selected.clear();
    selected.add(unit.id);
    exitRouteEditor();
  }

  function editRoute(unit: UnitSetup, placing = false): void {
    selectUnit(unit);
    mode = { kind: 'draw', unitId: unit.id, placing };
  }

  function exitRouteEditor(): void {
    mode = { kind: 'select' };
    activeVertex = undefined;
  }

  function updateRoute(unit: UnitSetup, path: MarchWaypoint[]): void {
    unit.path = path;
    if (deletedRoute?.unit === unit) deletedRoute = undefined;
  }

  function timingControls(unit: UnitSetup): string {
    if (mode.kind !== 'draw' || mode.placing || !unit.path.length) return '';
    if (activeVertex !== undefined) {
      if (activeVertex === unit.path.length - 1) return '';
      return `<label class="route-timing">頂点 ${activeVertex + 1} に到着してから
        <input type="number" data-route-seconds="waypoint" aria-label="頂点での待機秒数" min="0" step="0.1" value="${esc(String(unit.path[activeVertex].wait ?? 0))}"> 秒待つ</label>`;
    }
    const start = unit.marchStart;
    const contact = start?.kind === 'contact';
    return `<div class="route-timing">
      <label>出発の合図 <select id="march-trigger">
        <option value="">開戦からの時間</option>
        ${plan.army.units.map((ally, index) => ally === unit ? '' : `<option value="${esc(ally.id)}"
          ${contact && start.allyId === ally.id ? 'selected' : ''}>${unitLabel(ally, index)}の接敵</option>`).join('')}
      </select></label>
      ${contact ? '' : `<label>開戦から <input type="number" data-route-seconds="departure" aria-label="出発までの秒数"
        min="0" step="0.1" value="${esc(String(start?.kind === 'time' ? start.seconds : 0))}"> 秒後に出発</label>`}
    </div>`;
  }

  function renderRouteControls(): void {
    const unit = routeUnit();
    if (!unit) {
      routeControls.textContent = '部隊をタップして経路を描く。矢印をタップして編集。';
      return;
    }
    const editing = mode.kind === 'draw';
    const placing = mode.kind === 'draw' && mode.placing;
    const hasRoute = unit.path.length > 0;
    const vertexSelected = editing && !placing && activeVertex !== undefined;
    const title = `${unitLabel(unit, plan.army.units.indexOf(unit))}の進軍経路`;
    routeControls.innerHTML = `
      <strong><span class="swatch" style="background:${orderColor(unit.id)}"></span> ${title}</strong>
      <div class="route-actions">
        ${editing
          ? `${hasRoute && !placing ? '<button type="button" class="primary" data-route-action="add">＋ 終点から延ばす</button>' : ''}
             ${vertexSelected ? '<button type="button" data-route-action="delete-vertex" class="route-delete">頂点を削除</button>' : ''}`
          : `<button type="button" class="primary" data-route-action="edit">${hasRoute ? '経路を編集' : '経路を描く'}</button>`}
        ${hasRoute ? '<button type="button" data-route-action="delete" class="route-delete">経路を削除</button>' : ''}
        ${deletedRoute?.unit === unit ? '<button type="button" data-route-action="undo">削除を戻す</button>' : ''}
      </div>${timingControls(unit)}`;
  }

  routeControls.addEventListener('click', (ev) => {
    const action = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-route-action]')?.dataset.routeAction;
    const unit = routeUnit();
    if (!unit || !action) return;
    if (action === 'edit' || action === 'add') {
      editRoute(unit, action === 'add' || unit.path.length === 0);
    } else if (action === 'delete' || (action === 'delete-vertex' && activeVertex !== undefined)) {
      deletedRoute = { unit, path: unit.path };
      unit.path = action === 'delete' ? [] : unit.path.filter((_, index) => index !== activeVertex);
      activeVertex = undefined;
      if (!unit.path.length) {
        deletedRoute.start = unit.marchStart;
        delete unit.marchStart;
        selectUnit(unit);
      }
    } else if (action === 'undo' && deletedRoute?.unit === unit) {
      unit.path = deletedRoute.path;
      if (deletedRoute.start) unit.marchStart = deletedRoute.start;
      deletedRoute = undefined;
      editRoute(unit);
    }
    commit();
    routeControls.querySelector('button')?.focus({ preventScroll: true });
  });
  routeControls.addEventListener('input', (ev) => {
    const input = ev.target;
    const unit = editingUnit();
    if (!(input instanceof HTMLInputElement) || !input.dataset.routeSeconds || !unit) return;
    const seconds = input.valueAsNumber;
    if (!Number.isFinite(seconds) || seconds < 0) return;
    if (input.dataset.routeSeconds === 'departure') {
      unit.marchStart = { kind: 'time', seconds };
    } else if (activeVertex !== undefined && activeVertex < unit.path.length - 1) {
      const path = [...unit.path];
      path[activeVertex] = { ...path[activeVertex], wait: seconds };
      updateRoute(unit, path);
    }
    savePlan(plan);
  });
  routeControls.addEventListener('change', (ev) => {
    const control = ev.target;
    const unit = editingUnit();
    if (control instanceof HTMLInputElement && unit && (!Number.isFinite(control.valueAsNumber) || control.valueAsNumber < 0)) {
      const start = unit.marchStart;
      const previous = control.dataset.routeSeconds === 'departure'
        ? start?.kind === 'time' ? start.seconds : 0
        : activeVertex === undefined ? 0 : unit.path[activeVertex].wait ?? 0;
      control.value = String(previous);
    }
    if (!(control instanceof HTMLSelectElement) || control.id !== 'march-trigger' || !unit) return;
    unit.marchStart = control.value ? { kind: 'contact', allyId: control.value } : { kind: 'time', seconds: 0 };
    commit();
    routeControls.querySelector<HTMLSelectElement>('#march-trigger')?.focus({ preventScroll: true });
  });

  const commit = () => {
    savePlan(plan);
    errors = [];
    renderPanel();
    draw();
  };

  function closeRouteEditor(): void {
    if (mode.kind !== 'draw' || drag) return;
    exitRouteEditor();
    renderRouteControls();
    draw();
  }

  routeEditor.addEventListener('pointerleave', (ev) => {
    if (ev.pointerType !== 'touch') closeRouteEditor();
  });
  document.addEventListener('pointerdown', (ev) => {
    if (ev.target instanceof Node && !routeEditor.contains(ev.target)) closeRouteEditor();
  }, { signal: setupListeners.signal });

  function draw(): void {
    drawField(ctx, view, ['player']);
    const editing = editingUnit();
    const waypoint = drag?.kind === 'waypoint' ? drag : undefined;
    const editingPath = waypoint
      ? editing?.path.map((point, index) => index === waypoint.index ? waypoint.point : point)
      : editing?.path;
    const pathFor = (u: UnitSetup) => u === editing && editingPath ? editingPath : u.path;
    const draft = drag?.kind === 'draw' ? drag : undefined;
    for (const u of plan.army.units) drawUnitRanges(ctx, view, u.pos, fieldLines);
    for (const u of plan.army.units) {
      if (fieldLines.route || u === editing) drawArrow(ctx, view, u.pos, pathFor(u), orderColor(u.id));
    }
    if (draft?.end) drawArrow(ctx, view, draft.anchor, [draft.end], '#333333');
    for (const u of plan.army.units) {
      const path = u.path.length === 0 && u === editing && draft?.end ? [draft.end] : pathFor(u);
      drawUnit(ctx, view, u.pos, initialHeading(u.pos, path, 'player'), 'player', u.type, cfg.unitStrength, {
        selected: selected.has(u.id),
        orderColor: fieldLines.route && u.path.length > 0 ? orderColor(u.id) : undefined,
      });
    }
    if (editing && editingPath) {
      ctx.save();
      ctx.strokeStyle = orderColor(editing.id);
      ctx.lineWidth = 2;
      for (const [index, point] of editingPath.entries()) {
        const endpoint = index === editingPath.length - 1;
        if (endpoint && draft?.end) continue;
        const p = view.toScreen(point);
        ctx.fillStyle = index === activeVertex ? orderColor(editing.id) : '#fff';
        ctx.beginPath();
        ctx.arc(p.x, p.y, endpoint ? 4 : 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }
    if (drag?.kind === 'box') {
      const a = view.toScreen(drag.from);
      const b = view.toScreen(drag.to);
      ctx.strokeStyle = '#333';
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y));
      ctx.setLineDash([]);
    }
    const placing = mode.kind === 'draw' && mode.placing;
    hint.textContent = placing
      ? '線の行き先をタップするか、ドラッグして指定します。'
      : editing
        ? '線の途中をタップして頂点を追加。丸印はドラッグで移動、タップで選択。変更は自動で保存されます。'
        : '部隊をドラッグして配置を移動。空き地をドラッグすると複数選択できます（Shift で追加）。';
  }

  /** 選択中の部隊をまとめて delta だけ動かす（配置範囲内に収め、重なるなら動かさない） */
  function tryMoveSelected(delta: Vec): void {
    const { yMin, yMax } = deployRange('player', cfg);
    const sel = plan.army.units.filter((u) => selected.has(u.id));
    let dx = delta.x;
    let dy = delta.y;
    for (const u of sel) {
      dx = Math.min(Math.max(dx, -u.pos.x), cfg.fieldSize - u.pos.x);
      dy = Math.min(Math.max(dy, yMin - u.pos.y), yMax - u.pos.y);
    }
    const moved = sel.map((u) => ({ x: u.pos.x + dx, y: u.pos.y + dy }));
    const others = plan.army.units.filter((u) => !selected.has(u.id));
    for (const p of moved)
      for (const o of others)
        if (Math.hypot(p.x - o.pos.x, p.y - o.pos.y) < cfg.unitDiameter - EPS) return;
    sel.forEach((u, i) => (u.pos = moved[i]));
  }

  const fieldPoint = (ev: PointerEvent): Vec => {
    const r = canvas.getBoundingClientRect();
    return view.toField({ x: (ev.clientX - r.left) * view.size / r.width, y: (ev.clientY - r.top) * view.size / r.height });
  };
  const fieldDistance = (pixels: number) => pixels * view.size / (canvas.getBoundingClientRect().width * VIEW.scale);
  const clampField = (p: Vec): Vec => ({
    x: Math.min(Math.max(p.x, 0), cfg.fieldSize),
    y: Math.min(Math.max(p.y, 0), cfg.fieldSize),
  });
  const routeDestination = (anchor: Vec, p: Vec): Vec | undefined => {
    const end = clampField(p);
    return dist(anchor, end) > 0.05 ? end : undefined;
  };

  function routeSegmentAt(unit: UnitSetup, p: Vec, limit: number) {
    let nearest: { index: number; point: Vec; gap: number } | undefined;
    let from = unit.pos;
    for (const [index, end] of unit.path.entries()) {
      const delta = sub(end, from);
      const offset = sub(p, from);
      const lengthSquared = delta.x ** 2 + delta.y ** 2;
      if (lengthSquared > EPS ** 2) {
        const fraction = Math.min(1, Math.max(0, (offset.x * delta.x + offset.y * delta.y) / lengthSquared));
        const point = { x: from.x + delta.x * fraction, y: from.y + delta.y * fraction };
        const gap = dist(p, point);
        if (gap < limit) {
          nearest = { index, point, gap };
          limit = gap;
        }
      }
      from = end;
    }
    return nearest;
  }

  function routeAt(p: Vec): UnitSetup | undefined {
    if (!fieldLines.route) return undefined;
    let nearest: UnitSetup | undefined;
    let distance = fieldDistance(12);
    // 等距離なら、盤面で上に描かれた経路を選ぶ。
    for (const unit of [...plan.army.units].reverse()) {
      const segment = routeSegmentAt(unit, p, distance);
      if (!segment) continue;
      nearest = unit;
      distance = segment.gap;
    }
    return nearest;
  }

  function tappableRoute(p: Vec, unit: UnitSetup | undefined): UnitSetup | undefined {
    if (unit && unitBodyContains(cfg, unit.pos, initialHeading(unit.pos, unit.path, 'player'), p)) return undefined;
    return routeAt(p);
  }

  function waypointAt(unit: UnitSetup, p: Vec): number | undefined {
    const { path } = unit;
    let nearest: number | undefined;
    const hitRadius = fieldDistance(14);
    let distance = hitRadius;
    const endpoint = path.length - 1;
    for (let index = endpoint; index >= 0; index--) {
      const point = path[index];
      const gap = dist(p, point);
      const before = dist(point, path[index - 1] ?? unit.pos);
      const after = index < endpoint ? dist(point, path[index + 1]) : Infinity;
      // 短い区間でも、隣の丸印との間に線をタップできる領域を残す。
      const radius = Math.min(hitRadius, before > EPS ? before * 0.4 : Infinity, after > EPS ? after * 0.4 : Infinity);
      if (gap >= radius) continue;
      // 終点と重なった中間点をつかんで離せるようにする。
      if (gap < distance || (gap === distance && nearest === endpoint)) {
        nearest = index;
        distance = gap;
      }
    }
    return nearest;
  }

  function editRouteAt(p: Vec): void {
    const editing = editingUnit();
    if (!editing) return;
    const unit = unitAt(p);
    if (unit && unitBodyContains(cfg, unit.pos, initialHeading(unit.pos, unit.path, 'player'), p)) {
      selectUnit(unit);
      return;
    }
    const segment = routeSegmentAt(editing, p, fieldDistance(12));
    if (segment) {
      const start = editing.path[segment.index - 1] ?? editing.pos;
      const end = editing.path[segment.index];
      if (dist(start, segment.point) > 0.05 && dist(end, segment.point) > 0.05) {
        const path = [...editing.path];
        path.splice(segment.index, 0, segment.point);
        updateRoute(editing, path);
        activeVertex = segment.index;
      }
      return;
    }
    const route = routeAt(p);
    if (route) {
      editRoute(route);
      return;
    }
    if (unit) selectUnit(unit);
    else exitRouteEditor();
  }

  canvas.addEventListener('pointerdown', (ev) => {
    if (!ev.isPrimary || ev.button !== 0) return;
    canvas.setPointerCapture(ev.pointerId);
    const p = fieldPoint(ev);
    const editing = editingUnit();
    if (editing) {
      const placing = mode.kind === 'draw' && mode.placing;
      const waypoint = placing ? undefined : waypointAt(editing, p);
      if (waypoint === undefined) {
        const anchor = editing.path.at(-1) ?? editing.pos;
        drag = { kind: 'draw', from: p, anchor, moved: false };
      } else {
        const point = editing.path[waypoint];
        drag = { kind: 'waypoint', index: waypoint, offset: sub(point, p), point };
        activeVertex = waypoint;
      }
      draw();
      return;
    }
    const u = unitAt(p);
    const route = ev.shiftKey ? undefined : tappableRoute(p, u);
    if (u) {
      if (ev.shiftKey) {
        if (selected.has(u.id)) selected.delete(u.id);
        else selected.add(u.id);
      } else if (!selected.has(u.id)) {
        selected.clear();
        selected.add(u.id);
      }
      drag = selected.has(u.id) ? { kind: 'move', last: p, route } : null;
    } else {
      if (!ev.shiftKey) selected.clear();
      drag = { kind: 'box', from: p, to: p, route };
    }
    renderPanel();
    draw();
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!ev.isPrimary || !drag) return;
    const p = fieldPoint(ev);
    if (drag.kind === 'move') {
      if (drag.route && dist(drag.last, p) <= fieldDistance(8)) return;
      drag.route = undefined;
      tryMoveSelected({ x: p.x - drag.last.x, y: p.y - drag.last.y });
      drag.last = p;
    } else if (drag.kind === 'box') {
      drag.to = p;
      if (dist(drag.from, p) > fieldDistance(8)) drag.route = undefined;
    } else if (drag.kind === 'waypoint') {
      drag.point = clampField(add(p, drag.offset));
    } else {
      drag.moved ||= dist(drag.from, p) > fieldDistance(8);
      drag.end = drag.moved ? routeDestination(drag.anchor, p) : undefined;
    }
    draw();
  });
  canvas.addEventListener('pointerup', (ev) => {
    if (!ev.isPrimary || !drag) return;
    const p = fieldPoint(ev);
    if (drag.kind === 'move' && drag.route && dist(drag.last, p) <= fieldDistance(8)) {
      editRoute(drag.route);
    } else if (drag.kind === 'box' && drag.route && dist(drag.from, p) <= fieldDistance(8)) {
      editRoute(drag.route);
    } else if (drag.kind === 'box') {
      const x0 = Math.min(drag.from.x, drag.to.x), x1 = Math.max(drag.from.x, drag.to.x);
      const y0 = Math.min(drag.from.y, drag.to.y), y1 = Math.max(drag.from.y, drag.to.y);
      for (const u of plan.army.units)
        if (u.pos.x >= x0 && u.pos.x <= x1 && u.pos.y >= y0 && u.pos.y <= y1) selected.add(u.id);
    } else if (drag.kind === 'draw' && mode.kind === 'draw') {
      const moved = drag.moved || dist(drag.from, p) > fieldDistance(8);
      if (mode.placing || moved) {
        const end = routeDestination(drag.anchor, p);
        const editing = editingUnit();
        if (end && editing) {
          updateRoute(editing, [...editing.path, end]);
          mode.placing = false;
          activeVertex = undefined;
        }
      } else if (!moved) {
        editRouteAt(p);
      }
    } else if (drag.kind === 'waypoint') {
      const editing = editingUnit();
      if (editing) {
        const point = clampField(add(p, drag.offset));
        if (dist(point, editing.path[drag.index]) > EPS) {
          const path = [...editing.path];
          path[drag.index] = { ...path[drag.index], ...point };
          updateRoute(editing, path);
        }
      }
    }
    const bounds = routeEditor.getBoundingClientRect();
    if (ev.clientX < bounds.left || ev.clientX > bounds.right || ev.clientY < bounds.top || ev.clientY > bounds.bottom) {
      exitRouteEditor();
    }
    drag = null;
    commit();
  });
  canvas.addEventListener('pointercancel', (ev) => {
    if (!ev.isPrimary || !drag) return;
    drag = null;
    commit();
  });

  function renderPanel(): void {
    renderRouteControls();
    const count = (t: UnitType) => plan.army.units.filter((u) => u.type === t).length;
    const selCount = selected.size;
    const units = plan.army.units;
    panel.innerHTML = `
      <section>
        <h2>編制</h2>
        <p>槍隊 ${count('spear')}／騎馬隊 ${count('cavalry')}／弓隊 ${count('archer')}（計 ${plan.army.units.length} 部隊・各 ${cfg.unitStrength.toLocaleString()} 人）</p>
        <p class="small">相性：槍 &gt; 騎馬、騎馬 &gt; 弓、弓 &gt; 槍</p>
        <div class="row">選択中の部隊を
          ${(['spear', 'cavalry', 'archer'] as UnitType[]).map((t) => `<button data-type="${t}" ${selCount ? '' : 'disabled'}>${TYPE_NAME[t]}</button>`).join('')}
          にする</div>
      </section>
      <section>
        <h2>部隊ごとの指示</h2>
        <div class="row">
          <p class="small">選択中：${selCount} 部隊</p>
          <button id="sel-all">全選択</button>
        </div>
        <table class="orders">
          ${units
            .map(
              (u, i) => `
            <tr class="${selected.has(u.id) ? 'active' : ''}">
              <td><span class="swatch" style="background:${orderColor(u.id)}"></span></td>
              <td><button data-select-unit="${i}">${i + 1} ${TYPE_NAME[u.type]}</button></td>
              <td>反応
                <select data-reaction="${i}" aria-label="${i + 1} ${TYPE_NAME[u.type]}の反応">
                  ${(['advance', 'hold', 'retreat'] as Reaction[]).map((r) => `<option value="${r}" ${u.reaction === r ? 'selected' : ''}>${REACTION_LABEL[r]}</option>`).join('')}
                </select></td>
            </tr>`,
            )
            .join('')}
        </table>
        <p class="small">索敵時は部隊ごとに反応します。矢印のない部隊は敵が見えない間、その場で待機します。</p>
      </section>
      <section>
        <h2>対戦設定</h2>
        <div class="row">敵プリセット
          <select id="preset">${PRESETS.map((p) => `<option value="${p.id}" ${plan.presetId === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
        </div>
        <p class="small">敵の配置は戦闘開始まで表示されません。</p>
        <div class="row">ダメージ方式
          <select id="dmg">
            <option value="all" ${plan.damageMode === 'all' ? 'selected' : ''}>接敵中の全員へ</option>
            <option value="single" ${plan.damageMode === 'single' ? 'selected' : ''}>1 部隊だけへ</option>
          </select>
        </div>
        <div class="row">
          <label for="ripple-radius">狼煙の最大半径</label>
          <input type="range" id="ripple-radius" min="0" max="${cfg.fieldSize}" step="0.1" value="${configFor(plan).battleRippleRadius}">
          <output id="ripple-radius-value" for="ripple-radius">${configFor(plan).battleRippleRadius} マス</output>
        </div>
        <p class="small">狼煙が届くと部隊ごとの指示に従います。未完了の進軍矢印を優先します。0マスで狼煙を無効にします。</p>
      </section>
      <section>
        <button id="start" class="primary">戦闘開始</button>
        <button id="reset">初期状態に戻す</button>
        ${errors.length ? `<ul class="errors">${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
      </section>`;

    panel.querySelectorAll<HTMLButtonElement>('[data-type]').forEach((b) =>
      b.addEventListener('click', () => {
        for (const u of plan.army.units) if (selected.has(u.id)) u.type = b.dataset.type as UnitType;
        commit();
      }),
    );
    panel.querySelector('#sel-all')!.addEventListener('click', () => {
      exitRouteEditor();
      drag = null;
      units.forEach((u) => selected.add(u.id));
      commit();
    });
    panel.querySelectorAll<HTMLButtonElement>('[data-select-unit]').forEach((b) =>
      b.addEventListener('click', () => {
        selectUnit(units[Number(b.dataset.selectUnit)]);
        renderPanel();
        draw();
        routeControls.querySelector('button')?.focus({ preventScroll: true });
      }),
    );
    panel.querySelectorAll<HTMLSelectElement>('[data-reaction]').forEach((s) =>
      s.addEventListener('change', () => {
        units[Number(s.dataset.reaction)].reaction = s.value as Reaction;
        commit();
      }),
    );
    panel.querySelector<HTMLSelectElement>('#preset')!.addEventListener('change', (e) => {
      plan.presetId = (e.target as HTMLSelectElement).value;
      commit();
    });
    panel.querySelector<HTMLSelectElement>('#dmg')!.addEventListener('change', (e) => {
      plan.damageMode = (e.target as HTMLSelectElement).value as PlayerPlan['damageMode'];
      commit();
    });
    const rippleRadius = panel.querySelector<HTMLInputElement>('#ripple-radius')!;
    const rippleValue = panel.querySelector<HTMLOutputElement>('#ripple-radius-value')!;
    rippleRadius.addEventListener('input', () => {
      plan.battleRippleRadius = rippleRadius.valueAsNumber;
      rippleValue.value = `${rippleRadius.value} マス`;
    });
    rippleRadius.addEventListener('change', () => savePlan(plan));
    panel.querySelector('#start')!.addEventListener('click', () => {
      errors = validateArmyForMatch(plan.army, 'player', configFor(plan));
      if (errors.length) {
        renderPanel();
        return;
      }
      savePlan(plan);
      setupListeners.abort();
      showBattle();
    });
    panel.querySelector('#reset')!.addEventListener('click', () => {
      if (!confirm('編制・配置・指示を初期状態に戻しますか？')) return;
      plan = defaultPlan();
      selected.clear();
      exitRouteEditor();
      drag = null;
      deletedRoute = undefined;
      commit();
    });
  }

  renderPanel();
  draw();
}

// ============================================================
// 戦闘画面
// ============================================================
const REASON_LABEL = { goal: '本陣到達', annihilation: '全滅', timeout: '時間切れ（残り総兵数で判定）' } as const;
const WINNER_LABEL = { player: 'プレイヤーの勝利', enemy: '敵の勝利', draw: '引き分け' } as const;

// 倍率表示の「×1」は観戦用に調整した基準再生速度。
const NORMAL_PLAYBACK_RATE = 0.65;

function showBattle(): void {
  const cfg = configFor(plan);
  const view = new View(cfg);
  const enemy = getPreset(plan.presetId);
  const setup = { player: structuredClone(plan.army), enemy: enemy.army };
  const unitNames = new Map<string, string>([
    ...setup.player.units.map((unit, index) => [`P:${unit.id}`, unitLabel(unit, index)] as const),
    ...setup.enemy.units.map((unit, index) => [`E:${unit.id}`, `敵 ${unitLabel(unit, index)}`] as const),
  ]);
  let result = runBattle(setup, cfg);
  let fingerprint = JSON.stringify(result);
  let rerunNote = '';
  let playT = 0;
  let playing = true;
  let speed = 1;
  let lastTs: number | null = null;
  let raf = 0;

  app.innerHTML = `
    <h1>自動配置戦略ゲーム（試作）— 戦闘</h1>
    ${RULES_LINK}
    <div class="layout">
      <div>
        ${fieldLineControls(true)}
        <canvas id="field"></canvas>
        <p class="hint">${fieldLegend(cfg)}　橙の波紋＝狼煙、！＝危機を感知</p>
        <p class="hint">予定経路の矢印は<span style="color:${MARCH_ROUTE_COLOR.player}">青が味方</span>、<span style="color:${MARCH_ROUTE_COLOR.enemy}">ピンクが敵</span></p>
      </div>
      <div class="panel">
        <section>
          <p>敵：${esc(enemy.name)}／ダメージ方式：${plan.damageMode === 'all' ? '接敵中の全員へ' : '1 部隊だけへ'}</p>
          <p class="clock" id="clock"></p>
          <table class="score" id="score"></table>
        </section>
        <section>
          <div class="row">
            <button id="play" class="primary"></button>
            速度 <select id="speed">
              ${[0.5, 1, 2, 4, 8].map((s) => `<option value="${s}" ${s === 1 ? 'selected' : ''}>×${s}</option>`).join('')}
            </select>
            <button id="restart">最初から</button>
          </div>
          <input type="range" id="seek" min="0" step="1" style="width:100%">
        </section>
        <section id="march-waits" hidden></section>
        <section id="result" class="result"></section>
        <section>
          <button id="rerun">同じ設定で再実行</button>
          <button id="back">設定に戻る</button>
          <p class="small" id="rerun-note"></p>
        </section>
      </div>
    </div>`;
  const canvas = document.getElementById('field') as HTMLCanvasElement;
  const ctx = setupCanvas(canvas, view);
  const clock = document.getElementById('clock')!;
  const score = document.getElementById('score')!;
  const marchWaits = document.getElementById('march-waits')!;
  const playBtn = document.getElementById('play') as HTMLButtonElement;
  const seek = document.getElementById('seek') as HTMLInputElement;
  const resultBox = document.getElementById('result')!;
  bindFieldLineControls(render);

  const lastIndex = () => result.frames.length - 1;
  const frameAt = (t: number): Frame => result.frames[Math.min(lastIndex(), Math.max(0, Math.floor(t / cfg.dt + 1e-9)))];

  function render(): void {
    const f = frameAt(playT);
    drawField(ctx, view, ['player', 'enemy']);
    if (fieldLines.enemyRoute) {
      // 重なる区間でも、味方の矢印の両脇に敵の枠線が見える太さで描く。
      for (const u of setup.enemy.units) drawArrow(ctx, view, u.pos, u.path, MARCH_ROUTE_COLOR.enemy, 1.45);
    }
    if (fieldLines.route) {
      for (const u of setup.player.units) drawArrow(ctx, view, u.pos, u.path, MARCH_ROUTE_COLOR.player);
    }
    if (fieldLines.ripple) {
      for (const ripple of f.ripples) drawBattleRipple(ctx, view, ripple);
    }
    for (const u of f.units) drawUnitRanges(ctx, view, u, fieldLines, u.engaged);
    for (const u of f.units) {
      if (u.alerted && !u.engaged) drawBattleAlert(ctx, view, u);
    }
    for (const u of f.units) drawUnit(ctx, view, u, u.heading, u.side, u.type, u.strength);

    clock.textContent = `経過 ${f.time.toFixed(2)} 秒 ／ 制限 ${cfg.timeLimit} 秒`;
    const sum = (s: Side) => f.units.filter((u) => u.side === s).reduce((a, u) => a + u.strength, 0);
    const cnt = (s: Side) => f.units.filter((u) => u.side === s).length;
    score.innerHTML = `
      <tr><th></th><th>残兵</th><th>部隊</th></tr>
      <tr class="p"><td>プレイヤー</td><td>${Math.ceil(sum('player')).toLocaleString()}</td><td>${cnt('player')}</td></tr>
      <tr class="e"><td>敵</td><td>${Math.ceil(sum('enemy')).toLocaleString()}</td><td>${cnt('enemy')}</td></tr>`;
    const waits = [];
    for (const unit of f.units) {
      const wait = unit.marchWait;
      if (!wait) continue;
      const reason = wait.kind === 'contact'
        ? `${unitNames.get(wait.allyId)}の接敵を待機中`
        : `${wait.kind === 'departure' ? '出発' : '再出発'}まであと ${wait.remaining.toFixed(2)} 秒`;
      waits.push(`<li>${unitNames.get(unit.id)}　${reason}</li>`);
    }
    marchWaits.hidden = waits.length === 0;
    marchWaits.innerHTML = waits.length ? `<h2>進軍待機中</h2><ul class="march-waits">${waits.join('')}</ul>` : '';
    seek.max = String(lastIndex());
    seek.value = String(Math.round(f.time / cfg.dt));
    playBtn.textContent = playing ? '一時停止' : '再生';

    const atEnd = f === result.frames[lastIndex()];
    resultBox.style.display = atEnd ? '' : 'none';
    if (atEnd) {
      resultBox.className = `result ${result.winner}`;
      resultBox.innerHTML = `
        <h2>${WINNER_LABEL[result.winner]}</h2>
        <p>終了理由：${REASON_LABEL[result.reason]}</p>
        <p>経過時間：${result.time.toFixed(2)} 秒</p>
        <p>残兵：プレイヤー ${Math.ceil(result.remaining.player).toLocaleString()} 人（${result.survivors.player} 部隊）／
           敵 ${Math.ceil(result.remaining.enemy).toLocaleString()} 人（${result.survivors.enemy} 部隊）</p>`;
    }
    document.getElementById('rerun-note')!.textContent = rerunNote;
  }

  function tick(ts: number): void {
    if (!app.hidden && lastTs !== null && playing) {
      playT += ((ts - lastTs) / 1000) * NORMAL_PLAYBACK_RATE * speed;
      if (playT >= result.time) {
        playT = result.time;
        playing = false;
      }
    }
    lastTs = ts;
    if (!app.hidden) render();
    raf = requestAnimationFrame(tick);
  }

  playBtn.addEventListener('click', () => {
    if (!playing && playT >= result.time) playT = 0;
    playing = !playing;
  });
  document.getElementById('speed')!.addEventListener('change', (e) => (speed = Number((e.target as HTMLSelectElement).value)));
  document.getElementById('restart')!.addEventListener('click', () => {
    playT = 0;
    playing = true;
  });
  seek.addEventListener('input', () => {
    playT = Number(seek.value) * cfg.dt;
    playing = false;
  });
  document.getElementById('rerun')!.addEventListener('click', () => {
    result = runBattle(setup, cfg);
    const fp = JSON.stringify(result);
    rerunNote = fp === fingerprint ? '再実行の結果は前回と完全に一致しました。' : '注意：前回と結果が異なります。';
    fingerprint = fp;
    playT = 0;
    playing = true;
  });
  document.getElementById('back')!.addEventListener('click', () => {
    cancelAnimationFrame(raf);
    showSetup();
  });
  raf = requestAnimationFrame(tick);
}

showSetup();

let stopRules: (() => void) | undefined;
function showLocation(): void {
  const rulesOpen = location.hash === '#/rules';
  app.hidden = rulesOpen;
  rulesPage.hidden = !rulesOpen;
  if (rulesOpen) {
    stopRules ??= showRules(rulesPage, configFor(plan), NORMAL_PLAYBACK_RATE);
    rulesPage.querySelector('h1')?.focus();
  } else if (stopRules) {
    stopRules();
    stopRules = undefined;
    rulesPage.replaceChildren();
    app.querySelector<HTMLElement>('.game-rules-link')?.focus();
  }
}

window.addEventListener('hashchange', showLocation);
showLocation();
