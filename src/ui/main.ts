import './style.css';
import { EPS } from '../core/config';
import { runBattle, type BattleEvent } from '../core/simulation';
import type { BattleResult, Frame, Reaction, Side, UnitType, Vec } from '../core/types';
import { deployRange, validateArmyForMatch } from '../core/validate';
import { getPreset, PRESETS } from '../data/presets';
import { centroid, drawArrow, drawField, drawUnit, GROUP_COLORS, LEGEND_HTML, setupCanvas, TYPE_NAME, View } from './render';
import { configFor, createGroup, defaultPlan, groupOf, loadPlan, savePlan, setPath, ungroup, type PlayerPlan } from './state';

const app = document.getElementById('app')!;
let plan: PlayerPlan = loadPlan();

const REACTION_LABEL: Record<Reaction, string> = { advance: '進む', hold: '止まる', retreat: '引く' };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function groupColor(groupId: string): string {
  const idx = plan.army.groups.findIndex((g) => g.id === groupId);
  return GROUP_COLORS[idx % GROUP_COLORS.length];
}

// ============================================================
// 設定画面
// ============================================================
function showSetup(): void {
  const cfg = configFor(plan);
  const view = new View(cfg);
  const selected = new Set<string>();
  let mode: { kind: 'select' } | { kind: 'draw'; groupId: string } = { kind: 'select' };
  let drag:
    | null
    | { kind: 'move'; last: Vec; moved: boolean }
    | { kind: 'box'; from: Vec; to: Vec }
    | { kind: 'draw'; points: Vec[] } = null;
  let errors: string[] = [];

  app.innerHTML = `
    <h1>自動配置戦略ゲーム（試作）— 設定</h1>
    <div class="layout">
      <div>
        <canvas id="field"></canvas>
        <p class="hint" id="hint"></p>
        <p class="hint">${LEGEND_HTML}　右上の色の点＝所属グループ</p>
      </div>
      <div class="panel" id="panel"></div>
    </div>`;
  const canvas = document.getElementById('field') as HTMLCanvasElement;
  const ctx = setupCanvas(canvas, view);
  const panel = document.getElementById('panel')!;
  const hint = document.getElementById('hint')!;

  const unitAt = (p: Vec) =>
    [...plan.army.units].reverse().find((u) => Math.hypot(u.pos.x - p.x, u.pos.y - p.y) <= cfg.unitDiameter / 2);

  /** 選択中の部隊がすべて同じグループなら、そのグループ */
  const activeGroup = () => {
    if (selected.size === 0) return null;
    const gs = new Set([...selected].map((id) => groupOf(plan.army, id).id));
    return gs.size === 1 ? plan.army.groups.find((g) => g.id === [...gs][0])! : null;
  };

  const commit = () => {
    savePlan(plan);
    errors = [];
    renderPanel();
    draw();
  };

  function draw(): void {
    drawField(ctx, view, ['player']);
    for (const g of plan.army.groups) {
      const us = plan.army.units.filter((u) => g.unitIds.includes(u.id));
      drawArrow(ctx, view, centroid(us.map((u) => u.pos)), g.path, groupColor(g.id));
    }
    if (drag?.kind === 'draw' && mode.kind === 'draw') {
      const g = plan.army.groups.find((x) => x.id === (mode as { groupId: string }).groupId)!;
      const us = plan.army.units.filter((u) => g.unitIds.includes(u.id));
      drawArrow(ctx, view, centroid(us.map((u) => u.pos)), drag.points, '#333');
    }
    for (const u of plan.army.units) {
      const g = groupOf(plan.army, u.id);
      drawUnit(ctx, view, u.pos, 'player', u.type, cfg.unitStrength, {
        selected: selected.has(u.id),
        groupColor: g.unitIds.length > 1 || g.path.length > 0 ? groupColor(g.id) : undefined,
      });
    }
    if (drag?.kind === 'box') {
      const a = view.toScreen(drag.from);
      const b = view.toScreen(drag.to);
      ctx.strokeStyle = '#333';
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y));
      ctx.setLineDash([]);
    }
    hint.textContent =
      mode.kind === 'draw'
        ? '戦場上をドラッグして矢印を描いてください（グループの基準点＝重心から、描いた線をたどります）。'
        : 'クリックで部隊を選択（Shift で追加）、空き地をドラッグで範囲選択、選択中の部隊をドラッグで移動（配置範囲内のみ）。';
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
    return view.toField({ x: ev.clientX - r.left, y: ev.clientY - r.top });
  };
  const clampField = (p: Vec): Vec => ({
    x: Math.min(Math.max(p.x, 0), cfg.fieldSize),
    y: Math.min(Math.max(p.y, 0), cfg.fieldSize),
  });

  canvas.addEventListener('pointerdown', (ev) => {
    canvas.setPointerCapture(ev.pointerId);
    const p = fieldPoint(ev);
    if (mode.kind === 'draw') {
      drag = { kind: 'draw', points: [clampField(p)] };
      draw();
      return;
    }
    const u = unitAt(p);
    if (u) {
      if (ev.shiftKey) {
        if (selected.has(u.id)) selected.delete(u.id);
        else selected.add(u.id);
      } else if (!selected.has(u.id)) {
        selected.clear();
        selected.add(u.id);
      }
      drag = selected.has(u.id) ? { kind: 'move', last: p, moved: false } : null;
    } else {
      if (!ev.shiftKey) selected.clear();
      drag = { kind: 'box', from: p, to: p };
    }
    renderPanel();
    draw();
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    const p = fieldPoint(ev);
    if (drag.kind === 'move') {
      tryMoveSelected({ x: p.x - drag.last.x, y: p.y - drag.last.y });
      drag.last = p;
      drag.moved = true;
    } else if (drag.kind === 'box') {
      drag.to = p;
    } else {
      const q = clampField(p);
      const last = drag.points[drag.points.length - 1];
      if (Math.hypot(q.x - last.x, q.y - last.y) >= 0.3) drag.points.push(q);
    }
    draw();
  });
  canvas.addEventListener('pointerup', (ev) => {
    if (!drag) return;
    if (drag.kind === 'box') {
      const x0 = Math.min(drag.from.x, drag.to.x), x1 = Math.max(drag.from.x, drag.to.x);
      const y0 = Math.min(drag.from.y, drag.to.y), y1 = Math.max(drag.from.y, drag.to.y);
      for (const u of plan.army.units)
        if (u.pos.x >= x0 && u.pos.x <= x1 && u.pos.y >= y0 && u.pos.y <= y1) selected.add(u.id);
    } else if (drag.kind === 'draw' && mode.kind === 'draw') {
      const last = drag.points[drag.points.length - 1];
      const end = clampField(fieldPoint(ev));
      if (Math.hypot(end.x - last.x, end.y - last.y) > 0.05) drag.points.push(end);
      setPath(plan.army, mode.groupId, drag.points);
      mode = { kind: 'select' };
    }
    drag = null;
    commit();
  });

  function renderPanel(): void {
    const count = (t: UnitType) => plan.army.units.filter((u) => u.type === t).length;
    const ag = activeGroup();
    const selCount = selected.size;
    const groups = plan.army.groups;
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
        <h2>グループ</h2>
        <p class="small">選択中：${selCount} 部隊${ag ? `（グループ ${ag.id}）` : selCount ? '（複数グループにまたがる）' : ''}</p>
        <div class="row">
          <button id="mk-group" ${selCount >= 1 ? '' : 'disabled'}>選択した部隊でグループ作成</button>
          <button id="sel-all">全選択</button>
        </div>
        <table class="groups">
          ${groups
            .map(
              (g) => `
            <tr class="${ag?.id === g.id ? 'active' : ''}" data-gid="${g.id}">
              <td><span class="swatch" style="background:${groupColor(g.id)}"></span></td>
              <td class="gname">${g.id}<br><span class="small">${g.unitIds.length} 部隊</span></td>
              <td>反応
                <select data-reaction="${g.id}">
                  ${(['advance', 'hold', 'retreat'] as Reaction[]).map((r) => `<option value="${r}" ${g.reaction === r ? 'selected' : ''}>${REACTION_LABEL[r]}</option>`).join('')}
                </select></td>
              <td>
                <button data-draw="${g.id}" class="${mode.kind === 'draw' && mode.groupId === g.id ? 'on' : ''}">矢印を描く</button>
                <button data-clear="${g.id}" ${g.path.length ? '' : 'disabled'}>消す</button>
                ${g.unitIds.length > 1 ? `<button data-ungroup="${g.id}">解除</button>` : ''}
              </td>
            </tr>`,
            )
            .join('')}
        </table>
        <p class="small">矢印のないグループはその場で待機します。本陣へ行かせたい場合は本陣まで描いてください。</p>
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
    panel.querySelector('#mk-group')!.addEventListener('click', () => {
      createGroup(plan.army, [...selected]);
      commit();
    });
    panel.querySelector('#sel-all')!.addEventListener('click', () => {
      plan.army.units.forEach((u) => selected.add(u.id));
      commit();
    });
    panel.querySelectorAll<HTMLTableRowElement>('tr[data-gid]').forEach((tr) =>
      tr.querySelector('.gname')!.addEventListener('click', () => {
        selected.clear();
        groups.find((g) => g.id === tr.dataset.gid)!.unitIds.forEach((id) => selected.add(id));
        renderPanel();
        draw();
      }),
    );
    panel.querySelectorAll<HTMLSelectElement>('[data-reaction]').forEach((s) =>
      s.addEventListener('change', () => {
        groups.find((g) => g.id === s.dataset.reaction)!.reaction = s.value as Reaction;
        commit();
      }),
    );
    panel.querySelectorAll<HTMLButtonElement>('[data-draw]').forEach((b) =>
      b.addEventListener('click', () => {
        const gid = b.dataset.draw!;
        mode = mode.kind === 'draw' && mode.groupId === gid ? { kind: 'select' } : { kind: 'draw', groupId: gid };
        selected.clear();
        groups.find((g) => g.id === gid)!.unitIds.forEach((id) => selected.add(id));
        renderPanel();
        draw();
      }),
    );
    panel.querySelectorAll<HTMLButtonElement>('[data-clear]').forEach((b) =>
      b.addEventListener('click', () => {
        setPath(plan.army, b.dataset.clear!, []);
        commit();
      }),
    );
    panel.querySelectorAll<HTMLButtonElement>('[data-ungroup]').forEach((b) =>
      b.addEventListener('click', () => {
        ungroup(plan.army, b.dataset.ungroup!);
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
    panel.querySelector('#start')!.addEventListener('click', () => {
      errors = validateArmyForMatch(plan.army, 'player', configFor(plan));
      if (errors.length) {
        renderPanel();
        return;
      }
      savePlan(plan);
      showBattle();
    });
    panel.querySelector('#reset')!.addEventListener('click', () => {
      if (!confirm('編制・配置・指示を初期状態に戻しますか？')) return;
      plan = defaultPlan();
      selected.clear();
      mode = { kind: 'select' };
      commit();
    });
  }

  renderPanel();
  draw();
}

// ============================================================
// 戦闘画面
// ============================================================
type FullResult = BattleResult & { events: BattleEvent[] };

function simulate(): FullResult {
  const cfg = configFor(plan);
  return runBattle({ player: structuredClone(plan.army), enemy: getPreset(plan.presetId).army }, cfg);
}

const REASON_LABEL = { goal: '本陣到達', annihilation: '全滅', timeout: '時間切れ（残り総兵数で判定）' } as const;
const WINNER_LABEL = { player: 'プレイヤーの勝利', enemy: '敵の勝利', draw: '引き分け' } as const;

function showBattle(): void {
  const cfg = configFor(plan);
  const view = new View(cfg);
  let result = simulate();
  let fingerprint = JSON.stringify(result);
  let rerunNote = '';
  let playT = 0;
  let playing = true;
  let speed = 1;
  let lastTs: number | null = null;
  let raf = 0;

  app.innerHTML = `
    <h1>自動配置戦略ゲーム（試作）— 戦闘</h1>
    <div class="layout">
      <div><canvas id="field"></canvas><p class="hint">${LEGEND_HTML}</p></div>
      <div class="panel">
        <section>
          <p>敵：${esc(getPreset(plan.presetId).name)}／ダメージ方式：${plan.damageMode === 'all' ? '接敵中の全員へ' : '1 部隊だけへ'}</p>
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
  const playBtn = document.getElementById('play') as HTMLButtonElement;
  const seek = document.getElementById('seek') as HTMLInputElement;
  const resultBox = document.getElementById('result')!;

  const lastIndex = () => result.frames.length - 1;
  const frameAt = (t: number): Frame => result.frames[Math.min(lastIndex(), Math.max(0, Math.floor(t / cfg.dt + 1e-9)))];

  function render(): void {
    const f = frameAt(playT);
    drawField(ctx, view, ['player', 'enemy']);
    // 自軍の矢印のみ表示
    for (const g of plan.army.groups) {
      const us = plan.army.units.filter((u) => g.unitIds.includes(u.id));
      drawArrow(ctx, view, centroid(us.map((u) => u.pos)), g.path, groupColor(g.id) + '99');
    }
    for (const u of f.units) drawUnit(ctx, view, u, u.side, u.type, u.strength, { engaged: u.engaged });

    clock.textContent = `経過 ${f.time.toFixed(2)} 秒 ／ 制限 ${cfg.timeLimit} 秒`;
    const sum = (s: Side) => f.units.filter((u) => u.side === s).reduce((a, u) => a + u.strength, 0);
    const cnt = (s: Side) => f.units.filter((u) => u.side === s).length;
    score.innerHTML = `
      <tr><th></th><th>残兵</th><th>部隊</th></tr>
      <tr class="p"><td>プレイヤー</td><td>${Math.ceil(sum('player')).toLocaleString()}</td><td>${cnt('player')}</td></tr>
      <tr class="e"><td>敵</td><td>${Math.ceil(sum('enemy')).toLocaleString()}</td><td>${cnt('enemy')}</td></tr>`;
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
    if (lastTs !== null && playing) {
      playT += ((ts - lastTs) / 1000) * speed;
      if (playT >= result.time) {
        playT = result.time;
        playing = false;
      }
    }
    lastTs = ts;
    render();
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
    result = simulate();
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
