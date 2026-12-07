/* ポリオミノの裁合せ（最小ピース数）
   2 つのポリオミノ P・Q（同じマスの数）を、できるだけ少ないピースに切り分けて、P のピースを並べ替えて Q を作る。
   切る線はマスの辺だけ。ピースは平行移動と 90° ごとの回転だけで動かす（裏返さない。スライドの定義２と同じ）。
   探し方は、論文（Horiyama ほか, Computational Search for Polyomino Dissections）の Packing-Intersection と同じ考え方：
     ピースの数 k を小さい方から 1 つずつ増やし、P を k 個のピースに切り分ける方法と、Q を k 個に切り分ける方法を
     全部挙げ、ピースの形の組（多重集合）が同じものがあれば、その k が最小ピース数。
   論文は ZDD で切り分け方を挙げるが、ここでは画面で動かす大きさ（十数マスまで）なので、深さ優先でそのまま挙げる。
   どちらにも入る形（P と Q の両方の中に置ける形）だけをピースに使うと、挙げる数がぐっと減る。

   使い方：PolyDissect.mount(要素) で、その要素の中に画面を作る（幅 904・高さ 534 の枠）。
           PolyDissect.solve(P, Q) は計算だけ（P・Q はマスの座標 [x, y] の配列）。
           { flip: true } を渡すと裏返しも使う（論文は裏返しも使うので、論文の表 1 と突き合わせるときだけ使う）。 */
(function (root) {
  "use strict";

  /* ---------- 計算 ---------- */

  /* 90° ごとの回転（はじめの 4 つ）と裏返し（あとの 4 つ）。[a, b, c, d] は x' = a x + b y、y' = c x + d y（y は下向き） */
  const MATS = [[1, 0, 0, 1], [0, -1, 1, 0], [-1, 0, 0, -1], [0, 1, -1, 0],
                [-1, 0, 0, 1], [0, 1, 1, 0], [1, 0, 0, -1], [0, -1, -1, 0]];

  function apply(m, p) { return [m[0] * p[0] + m[1] * p[1], m[2] * p[0] + m[3] * p[1]]; }

  /* マスの並びを、左上を 0 にそろえて、上の行から左から順に並べた文字列にする */
  function normKey(cells) {
    let mx = Infinity, my = Infinity;
    cells.forEach(function (c) { if (c[0] < mx) mx = c[0]; if (c[1] < my) my = c[1]; });
    const q = cells.map(function (c) { return [c[0] - mx, c[1] - my]; });
    q.sort(function (a, b) { return a[1] - b[1] || a[0] - b[0]; });
    return q.map(function (c) { return c[0] + "," + c[1]; }).join(" ");
  }

  /* 形の名前（向きと位置によらない）。回転（と裏返し）した並びのうち、文字列がいちばん小さいもの */
  function canon(cells, nT) {
    let best = null;
    for (let t = 0; t < nT; t++) {
      const k = normKey(cells.map(function (c) { return apply(MATS[t], c); }));
      if (best === null || k < best) best = k;
    }
    return best;
  }

  /* ポリオミノの下ごしらえ：マスを上の行から順に 0, 1, 2, … と番号を付け、となりのマスをビットで持つ */
  function prep(cells) {
    const cs = cells.map(function (c) { return [c[0], c[1]]; });
    cs.sort(function (a, b) { return a[1] - b[1] || a[0] - b[0]; });
    const idx = new Map();
    cs.forEach(function (c, i) { idx.set(c[0] + "," + c[1], i); });
    const adj = cs.map(function (c) {
      let m = 0;
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
        const j = idx.get((c[0] + d[0]) + "," + (c[1] + d[1]));
        if (j !== undefined) m |= 1 << j;
      });
      return m;
    });
    return { cells: cs, n: cs.length, adj: adj, full: cs.length === 32 ? -1 : (1 << cs.length) - 1 };
  }

  function connected(poly) {
    if (poly.n === 0) return false;
    let seen = 1, front = 1;
    while (front) {
      let nx = 0, f = front;
      while (f) { const b = f & -f; f ^= b; nx |= poly.adj[31 - Math.clz32(b)]; }
      front = nx & ~seen; seen |= front;
    }
    return seen === poly.full;
  }

  function cellsOf(poly, mask) {
    const out = [];
    for (let m = mask; m; ) { const b = m & -m; m ^= b; out.push(poly.cells[31 - Math.clz32(b)]); }
    return out;
  }

  function popcount(m) { let c = 0; while (m) { m &= m - 1; c++; } return c; }

  /* つながったマスの組を全部挙げる（ESU のやり方。いちばん小さい番号のマスごとに分けて返す。どの組もちょうど 1 回出る） */
  function connectedSubsets(poly) {
    const byMin = [];
    for (let v = 0; v < poly.n; v++) {
      const list = [];
      const higher = ~((2 << v) - 1);   // 番号が v より大きいマス
      (function ext(sub, e, nbr) {
        list.push(sub);
        while (e) {
          const wb = e & -e; e ^= wb;
          const w = 31 - Math.clz32(wb);
          ext(sub | wb, e | (poly.adj[w] & ~nbr & higher), nbr | poly.adj[w] | wb);
        }
      })(1 << v, poly.adj[v] & higher, (1 << v) | poly.adj[v]);
      byMin.push(list);
    }
    return byMin;
  }

  /* P を、使ってよい形（allowed）のピースちょうど k 個に切り分ける方法を全部挙げ、形の組ごとに 1 つずつ残す */
  function dissections(poly, cand, k, limit) {
    const found = new Map();
    const chosen = [];
    let steps = 0;
    (function dfs(covered, used) {
      if (++steps > limit) throw new Error("too-many");
      if (covered === poly.full) {
        if (used === k) {
          const key = chosen.map(function (p) { return p.id; }).sort().join("|");
          if (!found.has(key)) found.set(key, chosen.map(function (p) { return p.mask; }));
        }
        return;
      }
      if (used === k) return;
      const rest = poly.n - popcount(covered);
      if (rest > (k - used) * cand.maxSize || rest < k - used) return;
      const c = 31 - Math.clz32(~covered & -~covered);   // まだ置いていないマスのうち、番号がいちばん小さいもの
      const list = cand.byMin[c];
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (p.mask & covered) continue;
        chosen.push(p);
        dfs(covered | p.mask, used + 1);
        chosen.pop();
      }
    })(0, 0);
    return found;
  }

  /* ピースの候補：P の中のつながったマスの組のうち、形が allowed に入るもの（大きいものから） */
  function candidates(poly, subsets, ids, allowed) {
    let maxSize = 0;
    const byMin = subsets.map(function (list) {
      const out = [];
      list.forEach(function (mask) {
        const id = ids.get(mask);
        if (!allowed.has(id)) return;
        const size = popcount(mask);
        if (size > maxSize) maxSize = size;
        out.push({ mask: mask, id: id, size: size });
      });
      out.sort(function (a, b) { return b.size - a.size; });
      return out;
    });
    return { byMin: byMin, maxSize: maxSize };
  }

  /* 計算の本体。P・Q はマスの座標の配列。返すもの：{ k, solutions: [{ shapes, p: [マスの配列…], q: [マスの配列…] }] }
     solutions は、最小ピース数で切り分ける方法を、形の組ごとに 1 つずつ（p[i] と q[i] が同じ形） */
  function solve(Pc, Qc, opts) {
    const nT = opts && opts.flip ? 8 : 4;
    const limit = (opts && opts.limit) || 2e7;
    const P = prep(Pc), Q = prep(Qc);
    if (P.n !== Q.n) throw new Error("size");
    if (!connected(P)) throw new Error("P-disconnected");
    if (!connected(Q)) throw new Error("Q-disconnected");
    const sP = connectedSubsets(P), sQ = connectedSubsets(Q);
    function shapeIds(poly, subsets) {
      const ids = new Map(), set = new Set();
      subsets.forEach(function (list) {
        list.forEach(function (m) { const id = canon(cellsOf(poly, m), nT); ids.set(m, id); set.add(id); });
      });
      return { ids: ids, set: set };
    }
    const iP = shapeIds(P, sP), iQ = shapeIds(Q, sQ);
    const common = new Set();
    iP.set.forEach(function (id) { if (iQ.set.has(id)) common.add(id); });
    const cP = candidates(P, sP, iP.ids, common), cQ = candidates(Q, sQ, iQ.ids, common);
    const lb = Math.max(1, Math.ceil(P.n / Math.max(cP.maxSize, 1)));
    for (let k = lb; k <= P.n; k++) {
      const fP = dissections(P, cP, k, limit);
      if (fP.size === 0) continue;
      const fQ = dissections(Q, cQ, k, limit);
      const sols = [];
      fP.forEach(function (pm, key) {
        if (!fQ.has(key)) return;
        sols.push(pair(P, Q, pm, fQ.get(key), iP.ids, iQ.ids));
      });
      if (sols.length) return { k: k, solutions: sols };
    }
    throw new Error("none");   // 1 マスずつに切れば必ずできるので、ここには来ない
  }

  /* 同じ形のピースどうしを組にする（P のピースの並びに、Q のピースを合わせる） */
  function pair(P, Q, pm, qm, idP, idQ) {
    const left = qm.slice();
    const out = { p: [], q: [], shapes: [] };
    pm.forEach(function (m) {
      const id = idP.get(m);
      const j = left.findIndex(function (x) { return idQ.get(x) === id; });
      out.p.push(cellsOf(P, m)); out.q.push(cellsOf(Q, left[j])); out.shapes.push(id);
      left.splice(j, 1);
    });
    return out;
  }

  /* P のピースを Q のピースへ重ねる動かし方。マスの中心 c は M c + t へ移る。
     回さない → 90° → −90° → 180° → 裏返し の順に、合うものを選ぶ */
  const PREF = [0, 1, 3, 2, 4, 5, 6, 7];
  function placement(pc, qc, nT) {
    const qs = qc.map(function (c) { return [c[0] + 0.5, c[1] + 0.5]; }).sort(function (a, b) { return a[1] - b[1] || a[0] - b[0]; });
    for (let i = 0; i < PREF.length; i++) {
      const t = PREF[i];
      if (t >= nT) continue;
      const m = MATS[t];
      const ts = pc.map(function (c) { return apply(m, [c[0] + 0.5, c[1] + 0.5]); }).sort(function (a, b) { return a[1] - b[1] || a[0] - b[0]; });
      const dx = qs[0][0] - ts[0][0], dy = qs[0][1] - ts[0][1];
      if (ts.every(function (p, j) { return p[0] + dx === qs[j][0] && p[1] + dy === qs[j][1]; })) return { m: m, t: [dx, dy], flip: t >= 4 };
    }
    return null;
  }

  /* ---------- 画面 ---------- */

  const W = 904, H = 534, GW = 9, GH = 9, S = 40;       // 枠の大きさ、盤のマスの数、マスの一辺（px）
  const BOARD = { P: [52, 88], Q: [492, 88] };          // 盤の左上（上の 40px は、結果を出すところ）
  const COLORS = ["#E5325F", "#1D81E9", "#00B050", "#FFC80A", "#9B5FC0", "#FF8C1A", "#00B4C8", "#8C6239", "#7F7F7F", "#F06EAA"];
  const LINE = "#231815", FILL = "#A6DCCB";
  const NS = "http://www.w3.org/2000/svg";

  /* 例（# がマス）。どちらも面積 20 の 2 つのポリオミノで、回転だけで最小ピース数は 4。
     例１：最小の切り方が 1 通りしかない（ピースの形の組が 1 つで、P も Q もその組での切り方が 1 つだけ）。ランダムな組を数千組試して見つけた。
     例２：模擬授業の資料の 35 枚目の 2 つ。最小の切り方（ピースの形の組）が 5 通り */
  const EXAMPLES = [
    { P: ["...#..", "#####.", ".##...", ".#####", "######", "....#."],
      Q: ["...#..", "...#..", "####..", "###...", ".###..", "..###.", "..####", "...#.."] },
    { P: ["##.##..", ".#####.", "...###.", "....##.", "....###", "....###"],
      Q: ["#..#...", "####...", ".##....", "..#.##.", "..#####", "...#...", "...#...", "...##.."] }
  ];

  function rows2cells(rows) {
    const out = [];
    rows.forEach(function (r, y) { for (let x = 0; x < r.length; x++) if (r[x] === "#") out.push([x, y]); });
    return out;
  }

  /* 例を盤の真ん中に置く */
  function centered(cells) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    cells.forEach(function (c) { x0 = Math.min(x0, c[0]); y0 = Math.min(y0, c[1]); x1 = Math.max(x1, c[0]); y1 = Math.max(y1, c[1]); });
    const dx = Math.floor((GW - (x1 - x0 + 1)) / 2) - x0, dy = Math.floor((GH - (y1 - y0 + 1)) / 2) - y0;
    return cells.map(function (c) { return [c[0] + dx, c[1] + dy]; });
  }

  function el(name, attrs, parent) {
    const e = document.createElementNS(NS, name);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }

  /* マスの組の外まわりの線（となりが同じ組でない辺）を、1 本の path にする */
  function outline(cells, ox, oy) {
    const set = new Set(cells.map(function (c) { return c[0] + "," + c[1]; }));
    let d = "";
    cells.forEach(function (c) {
      const x = ox + c[0] * S, y = oy + c[1] * S;
      if (!set.has(c[0] + "," + (c[1] - 1))) d += "M" + x + " " + y + "h" + S;
      if (!set.has(c[0] + "," + (c[1] + 1))) d += "M" + x + " " + (y + S) + "h" + S;
      if (!set.has((c[0] - 1) + "," + c[1])) d += "M" + x + " " + y + "v" + S;
      if (!set.has((c[0] + 1) + "," + c[1])) d += "M" + (x + S) + " " + y + "v" + S;
    });
    return d;
  }

  /* マスの組の中の線（となりが同じ組の辺） */
  function inner(cells, ox, oy) {
    const set = new Set(cells.map(function (c) { return c[0] + "," + c[1]; }));
    let d = "";
    cells.forEach(function (c) {
      const x = ox + c[0] * S, y = oy + c[1] * S;
      if (set.has((c[0] + 1) + "," + c[1])) d += "M" + (x + S) + " " + y + "v" + S;
      if (set.has(c[0] + "," + (c[1] + 1))) d += "M" + x + " " + (y + S) + "h" + S;
    });
    return d;
  }

  function ease(x) { return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }

  const MAXN = 20;   // これより多いと、探すのに数秒以上かかることがある（20 マスのランダムな組で、長いもので 2 秒ほど）
  const MSG = {
    "size": "P と Q のマスの数が違います",
    "P-disconnected": "P のマスがつながっていません",
    "Q-disconnected": "Q のマスがつながっていません",
    "too-many": "マスが多すぎて、探しきれませんでした",
    "empty": "P と Q にマスを置いてください",
    "big": "マスは " + MAXN + " 個までにしてください"
  };

  function mount(rootEl) {
    rootEl.classList.add("pd");
    rootEl.innerHTML =
      '<svg class="pd-svg" viewBox="0 0 ' + W + ' 462" aria-label="ポリオミノの裁合せ"></svg>' +
      '<div class="pd-bar">' +
      '<button type="button" class="pd-ex" data-i="0">例１</button>' +
      '<button type="button" class="pd-ex" data-i="1">例２</button>' +
      '<button type="button" class="pd-clear">全部消す</button>' +
      '<select class="pd-mem"><option value="">メモリ</option></select>' +
      '<span class="pd-gap"></span>' +
      '<button type="button" class="pd-solve">裁合せ</button>' +
      '<button type="button" class="pd-ans" disabled>答え</button>' +
      '<button type="button" class="pd-move" disabled>動かす</button>' +
      '<button type="button" class="pd-next" hidden>別の切り方</button>' +
      '</div>' +
      '<div class="pd-msg"></div>';
    const svg = rootEl.querySelector(".pd-svg");
    const memSel = rootEl.querySelector(".pd-mem");
    const msg = rootEl.querySelector(".pd-msg");
    const bSolve = rootEl.querySelector(".pd-solve"), bAns = rootEl.querySelector(".pd-ans");
    const bMove = rootEl.querySelector(".pd-move"), bNext = rootEl.querySelector(".pd-next");

    /* ans：答え（切り方）を出しているか。undo：形を変える前の P・Q（Ctrl + Z で戻す）。redo：戻した P・Q（Ctrl + Shift + Z でやり直す）。
       mem：裁合せを押した P・Q（メモリ。リロードで消える） */
    const state = { P: new Set(), Q: new Set(), res: null, ans: false, idx: 0, pos: 0, anim: null, undo: [], redo: [], mem: [] };
    let pieces = [];   // 画面のピース：{ g, cP, cQ, angle }

    /* スライドの中に置いたとき、クリックでページが送られないようにする */
    rootEl.addEventListener("click", function (e) { e.stopPropagation(); });
    // 押し終えたらフォーカスを外す（スライドの中で、Space や矢印のキーがページ送りに戻るように。メモリの一覧は選び終えたとき）
    rootEl.querySelectorAll("button").forEach(function (b) {
      b.addEventListener("click", function () { b.blur(); });
    });
    memSel.addEventListener("change", function () { memSel.blur(); });

    function cellsOfSet(s) { return Array.from(s).map(function (k) { return k.split(",").map(Number); }); }

    function clearResult() {
      if (state.anim) cancelAnimationFrame(state.anim);
      state.anim = null; state.res = null; state.ans = false; state.pos = 0; pieces = [];
      bAns.disabled = true; bMove.disabled = true; bMove.textContent = "動かす"; bNext.hidden = true;
    }

    /* 形を変える前に、今の P・Q を残す（Ctrl + Z で戻す。新しく形を変えたら、やり直しの分は消える） */
    function snap() { return { P: new Set(state.P), Q: new Set(state.Q) }; }
    function remember() { state.undo.push(snap()); state.redo = []; }
    function load(P, Q) { state.P = new Set(P); state.Q = new Set(Q); clearResult(); setMsg(""); draw(); }
    function undo() {
      const s = state.undo.pop();
      if (s) { state.redo.push(snap()); load(s.P, s.Q); }
    }
    function redo() {
      const s = state.redo.pop();
      if (s) { state.undo.push(snap()); load(s.P, s.Q); }
    }

    /* メモリ：裁合せを押した P・Q を残し、一覧から呼び出す（同じ形の組は 1 つだけ） */
    function same(a, b) { return a.size === b.size && Array.from(a).every(function (k) { return b.has(k); }); }
    function saveMem(k) {
      if (state.mem.some(function (m) { return same(m.P, state.P) && same(m.Q, state.Q); })) return;
      state.mem.push({ P: new Set(state.P), Q: new Set(state.Q), k: k });
      const o = document.createElement("option");
      o.value = state.mem.length - 1;
      o.textContent = state.mem.length + "：" + state.P.size + " マス（最小 " + k + " ピース）";
      memSel.appendChild(o);
    }

    function setMsg(t) { msg.textContent = t || ""; }

    function draw() {
      svg.textContent = "";
      ["P", "Q"].forEach(function (name) {
        const o = BOARD[name], set = state[name];
        el("text", { x: o[0], y: o[1] - 14, class: "pd-label" }, svg).textContent = name;
        el("text", { x: o[0] + 30, y: o[1] - 14, class: "pd-count" }, svg).textContent = set.size + " マス";
        el("rect", { x: o[0], y: o[1], width: GW * S, height: GH * S, class: "pd-board", "data-b": name }, svg);
        let d = "";
        for (let i = 1; i < GW; i++) d += "M" + (o[0] + i * S) + " " + o[1] + "v" + (GH * S);
        for (let j = 1; j < GH; j++) d += "M" + o[0] + " " + (o[1] + j * S) + "h" + (GW * S);
        el("path", { d: d, class: "pd-grid" }, svg);
        const cs = cellsOfSet(set);
        if (!cs.length) return;
        const ghost = !!(state.res && state.ans);   // 答えを出したあとは、もとの形を薄く残す（ピースはその上に重ねる）
        cs.forEach(function (c) {
          el("rect", { x: o[0] + c[0] * S, y: o[1] + c[1] * S, width: S, height: S, class: ghost ? "pd-ghost" : "pd-cell" }, svg);
        });
        el("path", { d: inner(cs, o[0], o[1]), class: ghost ? "pd-ghost-in" : "pd-in" }, svg);
        el("path", { d: outline(cs, o[0], o[1]), class: ghost ? "pd-ghost-out" : "pd-out" }, svg);
      });
      if (state.res && state.ans) drawPieces();
    }

    function drawPieces() {
      const sol = state.res.solutions[state.idx];
      const oP = BOARD.P, oQ = BOARD.Q;
      pieces = sol.p.map(function (pc, i) {
        const pl = placement(pc, sol.q[i], 4);
        const g = el("g", { class: "pd-piece" }, svg);
        pc.forEach(function (c) {
          el("rect", { x: oP[0] + c[0] * S, y: oP[1] + c[1] * S, width: S, height: S, fill: COLORS[i % COLORS.length] }, g);
        });
        el("path", { d: inner(pc, oP[0], oP[1]), class: "pd-pin" }, g);
        el("path", { d: outline(pc, oP[0], oP[1]), class: "pd-out" }, g);
        // ピースの中心（P の盤の上）と、動いた先の中心（Q の盤の上）
        let cx = 0, cy = 0;
        pc.forEach(function (c) { cx += c[0] + 0.5; cy += c[1] + 0.5; });
        cx /= pc.length; cy /= pc.length;
        const q = apply(pl.m, [cx, cy]);
        const angle = Math.atan2(pl.m[2], pl.m[0]);   // 回す角度（y が下向きなので、正は時計回り）
        return { g: g, cP: [oP[0] + cx * S, oP[1] + cy * S], cQ: [oQ[0] + (q[0] + pl.t[0]) * S, oQ[1] + (q[1] + pl.t[1]) * S],
                 angle: angle * 180 / Math.PI };
      });
      place(state.pos);
    }

    /* 動きの途中の形。pos は 0（P の上）〜 1（Q の上）。ピースは 1 つずつ少しずらして動き出す */
    const DUR = 1100, LAG = 260;
    function place(pos) {
      const total = DUR + LAG * Math.max(pieces.length - 1, 0);
      pieces.forEach(function (p, i) {
        const t = ease(Math.min(Math.max((pos * total - i * LAG) / DUR, 0), 1));
        const x = p.cP[0] + (p.cQ[0] - p.cP[0]) * t, y = p.cP[1] + (p.cQ[1] - p.cP[1]) * t - 40 * Math.sin(Math.PI * t);
        p.g.setAttribute("transform", "translate(" + x.toFixed(2) + " " + y.toFixed(2) + ") rotate(" + (p.angle * t).toFixed(2) + ") translate(" + (-p.cP[0]).toFixed(2) + " " + (-p.cP[1]).toFixed(2) + ")");
      });
    }

    function animateTo(target) {
      if (state.anim) cancelAnimationFrame(state.anim);
      const from = state.pos, total = DUR + LAG * Math.max(pieces.length - 1, 0);
      const span = Math.abs(target - from) * total;
      const t0 = performance.now();
      bMove.textContent = target === 1 ? "もどす" : "動かす";
      (function step(now) {
        const k = span ? Math.min((now - t0) / span, 1) : 1;
        state.pos = from + (target - from) * k;
        place(state.pos);
        state.anim = k < 1 ? requestAnimationFrame(step) : null;
      })(t0);
    }

    function solveNow() {
      clearResult();
      const P = cellsOfSet(state.P), Q = cellsOfSet(state.Q);
      if (!P.length || !Q.length) { setMsg(MSG.empty); draw(); return; }
      if (P.length > MAXN || Q.length > MAXN) { setMsg(MSG.big); draw(); return; }
      setMsg("探しています…");
      bSolve.disabled = true;
      draw();
      setTimeout(function () {
        try {
          const r = solve(P, Q);
          state.res = r; state.idx = 0; state.pos = 0;
          setMsg("最小ピース数：" + r.k + "　切り方：" + r.solutions.length + " 通り");   // 切り方そのものは「答え」で出す
          bAns.disabled = false;
          saveMem(r.k);
        } catch (e) {
          setMsg(MSG[e.message] || "計算できませんでした");
        }
        bSolve.disabled = false;
        draw();
      }, 30);
    }

    bSolve.addEventListener("click", solveNow);
    bAns.addEventListener("click", function () {
      if (!state.res || state.ans) return;
      state.ans = true;
      bAns.disabled = true;
      bMove.disabled = false;
      bNext.hidden = state.res.solutions.length < 2;
      bNext.textContent = "別の切り方（1/" + state.res.solutions.length + "）";
      draw();
    });
    bMove.addEventListener("click", function () { animateTo(state.pos > 0.5 ? 0 : 1); });
    bNext.addEventListener("click", function () {
      if (!state.res) return;
      state.idx = (state.idx + 1) % state.res.solutions.length;
      state.pos = 0;
      if (state.anim) cancelAnimationFrame(state.anim);
      state.anim = null;
      bMove.textContent = "動かす";
      bNext.textContent = "別の切り方（" + (state.idx + 1) + "/" + state.res.solutions.length + "）";
      draw();
    });
    rootEl.querySelector(".pd-clear").addEventListener("click", function () {
      if (!state.P.size && !state.Q.size) return;
      remember(); load([], []);
    });
    rootEl.querySelectorAll(".pd-ex").forEach(function (b) {
      b.addEventListener("click", function () {
        const ex = EXAMPLES[b.dataset.i];
        remember();
        load(centered(rows2cells(ex.P)).map(function (c) { return c.join(","); }),
             centered(rows2cells(ex.Q)).map(function (c) { return c.join(","); }));
      });
    });
    memSel.addEventListener("change", function () {
      const m = state.mem[memSel.value];
      memSel.value = "";
      if (!m) return;
      remember(); load(m.P, m.Q);
    });

    /* Ctrl + Z（Mac は ⌘ + Z も）で 1 つ戻す。Ctrl + Shift + Z（⌘ + Shift + Z）でやり直す。
       スライドの中に置いたときは、このページを出しているときだけ */
    document.addEventListener("keydown", function (e) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== "z") return;
      const pg = rootEl.closest(".page");
      if (pg && !pg.classList.contains("on")) return;
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
    });

    /* 盤のマスを押すと、置く・消す。押したまま動かすと、続けて同じことをする */
    let paint = null;
    function hit(e) {
      const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
      const p = pt.matrixTransform(svg.getScreenCTM().inverse());
      for (const name in BOARD) {
        const o = BOARD[name];
        const x = Math.floor((p.x - o[0]) / S), y = Math.floor((p.y - o[1]) / S);
        if (x >= 0 && x < GW && y >= 0 && y < GH) return { name: name, key: x + "," + y };
      }
      return null;
    }
    svg.addEventListener("pointerdown", function (e) {
      const h = hit(e);
      if (!h) return;
      e.preventDefault();
      if (state.res) { clearResult(); setMsg(""); }
      remember();   // 押したままなぞった分は、まとめて 1 つで戻る
      paint = { name: h.name, add: !state[h.name].has(h.key) };
      svg.setPointerCapture(e.pointerId);
      set(h);
    });
    svg.addEventListener("pointermove", function (e) {
      if (!paint) return;
      const h = hit(e);
      if (h && h.name === paint.name) set(h);
    });
    function end() { paint = null; }
    svg.addEventListener("pointerup", end);
    svg.addEventListener("pointercancel", end);
    function set(h) {
      const s = state[h.name];
      if (paint.add !== s.has(h.key)) {   // 置くときは空いたマスだけ、消すときは置いたマスだけ
        if (paint.add) s.add(h.key); else s.delete(h.key);
        draw();
      }
    }

    draw();
    return { state: state };
  }

  const api = { solve: solve, canon: canon, placement: placement, mount: mount, EXAMPLES: EXAMPLES, rows2cells: rows2cells };
  root.PolyDissect = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
