/* Land Rush — gameplay interactions.
 *
 * Draws the per-land overlay on the board (frames + numbered chips for the
 * current auction, dashed outlines for the next one, sold prices on owned land)
 * and wires the bid editor: field tabs, number field, slider, the
 * committed-vs-money line, and the Next field / Place Bids button.
 *
 * The board is a plain CSS grid of .gp-cell divs carrying their grid position and
 * auction state in data-* attributes; all geometry is derived from those here.
 */
(function () {
    'use strict';
    var SVGNS = 'http://www.w3.org/2000/svg';

    var board = document.getElementById('gp-board');
    if (!board) return;

    var money = parseInt(board.dataset.money, 10) || 0;
    var cells = Array.prototype.slice.call(board.querySelectorAll('.gp-cell'));

    // board dimensions
    var cols = 0, rows = 0;
    cells.forEach(function (c) {
        var x = +c.dataset.x, y = +c.dataset.y;
        if (x + 1 > cols) cols = x + 1;
        if (y + 1 > rows) rows = y + 1;
    });

    // group cells into lands
    var lands = {};
    cells.forEach(function (c) {
        var id = c.dataset.land;
        if (!lands[id]) lands[id] = { id: id, cells: [], set: {}, kind: '', num: 0, price: null };
        var x = +c.dataset.x, y = +c.dataset.y;
        lands[id].cells.push([x, y]);
        lands[id].set[x + ',' + y] = true;
        if (c.dataset.auction) { lands[id].kind = c.dataset.auction; lands[id].num = +c.dataset.num; }
        if (c.dataset.price != null) lands[id].price = +c.dataset.price;
    });

    var all = Object.keys(lands).map(function (k) { return lands[k]; });
    var curLands = all.filter(function (l) { return l.kind === 'cur'; })
                      .sort(function (a, b) { return a.num - b.num; });
    var nextLands = all.filter(function (l) { return l.kind === 'next'; });
    var ownedLands = all.filter(function (l) { return l.kind === '' && l.price != null; });

    // representative cell: the land cell closest to its centroid
    function rep(land) {
        var cs = land.cells, cx = 0, cy = 0;
        cs.forEach(function (p) { cx += p[0] + 0.5; cy += p[1] + 0.5; });
        cx /= cs.length; cy /= cs.length;
        var best = Infinity, r = cs[0];
        cs.forEach(function (p) {
            var d = Math.pow(p[0] + 0.5 - cx, 2) + Math.pow(p[1] + 0.5 - cy, 2);
            if (d < best) { best = d; r = p; }
        });
        return r;
    }

    // outline of a land as grid-coordinate line segments
    function edges(land) {
        var s = land.set, out = [];
        land.cells.forEach(function (p) {
            var x = p[0], y = p[1];
            if (!s[x + ',' + (y - 1)]) out.push([x, y, x + 1, y]);
            if (!s[(x + 1) + ',' + y]) out.push([x + 1, y, x + 1, y + 1]);
            if (!s[x + ',' + (y + 1)]) out.push([x, y + 1, x + 1, y + 1]);
            if (!s[(x - 1) + ',' + y]) out.push([x, y, x, y + 1]);
        });
        return out;
    }

    var svg = document.getElementById('gp-svg');
    svg.setAttribute('viewBox', '0 0 ' + cols + ' ' + rows);

    function line(e, cls) {
        var ln = document.createElementNS(SVGNS, 'line');
        ln.setAttribute('x1', e[0]); ln.setAttribute('y1', e[1]);
        ln.setAttribute('x2', e[2]); ln.setAttribute('y2', e[3]);
        ln.setAttribute('class', cls);
        return ln;
    }
    function pct(v, n) { return (v / n * 100) + '%'; }

    // --- bid state ---
    var form = document.getElementById('bid-form');
    var hidden = form ? Array.prototype.slice.call(form.querySelectorAll('input[name="bid"]')) : [];
    var bids = curLands.map(function (_, i) { return hidden[i] ? (parseInt(hidden[i].value, 10) || 0) : 0; });
    var editing = 0;

    function total() { return bids.reduce(function (a, b) { return a + b; }, 0); }
    function activeId() { return curLands.length ? curLands[editing].id : null; }

    function renderOverlay() {
        Array.prototype.slice.call(board.querySelectorAll('.gp-chip, .gp-price'))
            .forEach(function (e) { e.remove(); });
        while (svg.firstChild) svg.removeChild(svg.firstChild);

        var actId = activeId();

        // next auction: dashed outline
        nextLands.forEach(function (l) {
            edges(l).forEach(function (e) { svg.appendChild(line(e, 'gp-edge-next')); });
        });
        // current auction, non-active: lighter frame
        curLands.forEach(function (l) {
            if (l.id === actId) return;
            edges(l).forEach(function (e) { svg.appendChild(line(e, 'gp-edge-curblue')); });
        });
        // active field: a glow that breathes, clipped to the field interior so
        // the pulse stays inside its border, plus the solid border on top
        if (actId) {
            var al = lands[actId];
            var clip = document.createElementNS(SVGNS, 'clipPath');
            clip.setAttribute('id', 'gp-active-clip');
            al.cells.forEach(function (p) {
                var r = document.createElementNS(SVGNS, 'rect');
                r.setAttribute('x', p[0]); r.setAttribute('y', p[1]);
                r.setAttribute('width', 1); r.setAttribute('height', 1);
                clip.appendChild(r);
            });
            svg.appendChild(clip);
            edges(al).forEach(function (e) {
                var ln = line(e, 'gp-edge-glow');
                ln.setAttribute('clip-path', 'url(#gp-active-clip)');
                svg.appendChild(ln);
            });
            edges(al).forEach(function (e) { svg.appendChild(line(e, 'gp-edge-cur')); });
        }

        // sold prices on owned land
        ownedLands.forEach(function (l) {
            var r = rep(l), d = document.createElement('div');
            d.className = 'gp-price';
            d.style.left = pct(r[0] + 0.5, cols);
            d.style.top = pct(r[1] + 0.5, rows);
            d.textContent = l.price;
            board.appendChild(d);
        });
        // next-auction number chips (hollow)
        nextLands.forEach(function (l) {
            var r = rep(l), d = document.createElement('div');
            d.className = 'gp-chip gp-chip--next';
            d.style.left = pct(r[0] + 0.5, cols);
            d.style.top = pct(r[1] + 0.5, rows);
            d.textContent = l.num;
            board.appendChild(d);
        });
        // current-auction chips (show the bid once placed)
        curLands.forEach(function (l, i) {
            var r = rep(l), bid = bids[i] || 0, d = document.createElement('div');
            d.className = 'gp-chip gp-chip--cur' + (bid > 0 ? ' gp-chip--bid' : '') + (i === editing ? ' is-active' : '');
            d.style.left = pct(r[0] + 0.5, cols);
            d.style.top = pct(r[1] + 0.5, rows);
            if (bid > 0) d.innerHTML = '<span class="gp-lotno">' + l.num + '</span><span class="gp-amt">' + bid + '</span>';
            else d.textContent = l.num;
            board.appendChild(d);
        });
    }

    // The board overlay is all we need when there is no bid editor (spectator
    // view, or a finished game with no current auction).
    if (!curLands.length || !form) { renderOverlay(); return; }

    var tabs = Array.prototype.slice.call(document.querySelectorAll('.gp-tab'));
    var numEl = document.getElementById('gp-num');
    var rangeEl = document.getElementById('gp-range');
    var fieldEl = document.getElementById('gp-ed-field');
    var shapeEl = document.getElementById('gp-shape');
    var committedWrap = document.getElementById('gp-committed-wrap');
    var committedEl = document.getElementById('gp-committed');
    var overEl = document.getElementById('gp-over');
    var actionEl = document.getElementById('gp-action');
    var savedEl = document.getElementById('gp-saved');
    var hadBids = form.dataset.placed === '1';

    function shapeSVG(land) {
        var xs = land.cells.map(function (p) { return p[0]; });
        var ys = land.cells.map(function (p) { return p[1]; });
        var minX = Math.min.apply(null, xs), minY = Math.min.apply(null, ys);
        var w = Math.max.apply(null, xs) - minX + 1, h = Math.max.apply(null, ys) - minY + 1;
        var px = 16, out = '<svg width="' + (w * px) + '" height="' + (h * px) +
            '" viewBox="0 0 ' + w + ' ' + h + '" style="display:block">';
        land.cells.forEach(function (p) {
            out += '<rect x="' + (p[0] - minX) + '" y="' + (p[1] - minY) +
                '" width="1" height="1" fill="var(--brand)" stroke="var(--surface)" stroke-width="0.14"/>';
        });
        return out + '</svg>';
    }

    function updateEditor() {
        var l = curLands[editing];
        fieldEl.textContent = 'Field ' + l.num;
        shapeEl.innerHTML = shapeSVG(l);
        numEl.value = bids[editing];
        rangeEl.value = bids[editing];

        var t = total(), over = Math.max(0, t - money);
        committedEl.textContent = t;
        rangeEl.className = 'gp-range' + (over > 0 ? ' warn' : '');
        if (over > 0) {
            committedWrap.classList.add('over');
            overEl.hidden = false;
            overEl.textContent = '−' + over + ' over';
        } else {
            committedWrap.classList.remove('over');
            overEl.hidden = true;
        }

        if (editing === curLands.length - 1) {
            actionEl.textContent = hadBids ? 'Update Bids' : 'Place Bids';
            actionEl.className = 'gp-btn gp-btn--primary';
        } else {
            actionEl.textContent = 'Next field →';
            actionEl.className = 'gp-btn gp-btn--secondary';
        }

        tabs.forEach(function (tb, i) {
            tb.classList.toggle('on', i === editing);
            var v = tb.querySelector('.gp-tab-val');
            if (v) v.textContent = bids[i] > 0 ? bids[i] : '—';
        });
    }

    function setBid(v) {
        v = Math.max(0, Math.min(money, v | 0));
        bids[editing] = v;
        if (hidden[editing]) hidden[editing].value = v;
        if (savedEl) savedEl.style.display = 'none';
        renderOverlay();
        updateEditor();
    }

    function select(idx) {
        editing = idx;
        renderOverlay();
        updateEditor();
        numEl.focus({ preventScroll: true });
        numEl.select();
    }

    // Advance to the next field, or submit when editing the last one.
    function advance() {
        if (editing === curLands.length - 1) form.submit();
        else select(editing + 1);
    }

    numEl.addEventListener('input', function () {
        var n = parseInt(('' + numEl.value).replace(/\D/g, ''), 10);
        setBid(isNaN(n) ? 0 : n);
    });
    numEl.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); advance(); }
    });
    rangeEl.addEventListener('input', function () { setBid(parseInt(rangeEl.value, 10)); });

    tabs.forEach(function (tb, i) { tb.addEventListener('click', function () { select(i); }); });

    // cells grouped by land, so hovering anywhere lights the whole field
    var cellsByLand = {};
    cells.forEach(function (c) {
        (cellsByLand[c.dataset.land] = cellsByLand[c.dataset.land] || []).push(c);
    });
    function setHover(land, on) {
        (cellsByLand[land] || []).forEach(function (c) { c.classList.toggle('gp-hover', on); });
    }

    cells.forEach(function (c) {
        if (c.dataset.auction !== 'cur') return;
        c.addEventListener('click', function () {
            var idx = curLands.findIndex(function (l) { return l.id === c.dataset.land; });
            if (idx >= 0) select(idx);
        });
        c.addEventListener('mouseenter', function () { setHover(c.dataset.land, true); });
        c.addEventListener('mouseleave', function () { setHover(c.dataset.land, false); });
    });

    actionEl.addEventListener('click', advance);

    renderOverlay();
    updateEditor();
    numEl.focus({ preventScroll: true });
    numEl.select();
})();
