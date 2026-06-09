/* Land Rush — gameplay interactions.
 *
 * The board overlay (auction chips, the sold price) is rendered server-side as
 * grid-spanning .gp-slot elements (see field.py Land.label_rect + game.html). This
 * script only updates the current-auction chips as the player edits their bids,
 * and wires the bid editor: field tabs, number field, slider, the
 * committed-vs-money line, and the Next field / Place Bids button.
 *
 * The board is a CSS grid of .gp-cell divs carrying their land id and auction
 * state in data-* attributes; the current lots are derived from those.
 */
(function () {
    'use strict';

    var board = document.getElementById('gp-board');
    if (!board) return;

    var money = parseInt(board.dataset.money, 10) || 0;
    var cells = Array.prototype.slice.call(board.querySelectorAll('.gp-cell'));

    // group current-auction cells into lands, ordered by lot number
    var lands = {};
    cells.forEach(function (c) {
        if (c.dataset.auction !== 'cur') return;
        var id = c.dataset.land;
        if (!lands[id]) lands[id] = { id: id, num: +c.dataset.num, cells: [] };
        lands[id].cells.push([+c.dataset.x, +c.dataset.y]);
    });
    var curLands = Object.keys(lands).map(function (k) { return lands[k]; })
                         .sort(function (a, b) { return a.num - b.num; });

    // --- bid state ---
    var form = document.getElementById('bid-form');
    var hidden = form ? Array.prototype.slice.call(form.querySelectorAll('input[name="bid"]')) : [];
    var bids = curLands.map(function (_, i) { return hidden[i] ? (parseInt(hidden[i].value, 10) || 0) : 0; });
    var editing = 0;

    // server-rendered current-auction chip slots, indexed by lot
    var curSlots = [];
    Array.prototype.slice.call(board.querySelectorAll('.gp-slot[data-cur]'))
        .forEach(function (s) { curSlots[+s.dataset.cur] = s; });

    function total() { return bids.reduce(function (a, b) { return a + b; }, 0); }
    function activeId() { return curLands.length ? curLands[editing].id : null; }

    // Show the bid amount on each current-auction chip once entered, highlight the
    // field being edited, and pulse its cells.
    function updateChips() {
        var actId = activeId();
        curSlots.forEach(function (slot, i) {
            var bid = bids[i] || 0, chip = slot.querySelector('.gp-chip');
            chip.className = 'gp-chip gp-chip--cur' + (bid > 0 ? ' gp-chip--bid' : '') + (i === editing ? ' is-active' : '');
            chip.innerHTML = bid > 0
                ? '<span class="gp-lotno">' + (i + 1) + '</span><span class="gp-amt">' + bid + '</span>'
                : '<span class="gp-lotno">' + (i + 1) + '</span>';
        });
        cells.forEach(function (c) {
            if (c.dataset.auction === 'cur') c.classList.toggle('gp-editing', c.dataset.land === actId);
        });
    }

    // No editor (spectator view, or a finished game with no current auction): the
    // static server-rendered chips are all we need.
    if (!curLands.length || !form) return;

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
        updateChips();
        updateEditor();
    }

    // Focus the bid input only on keyboard-and-mouse devices; on touch devices
    // it would pop the screen keyboard, also when just switching fields.
    var autofocus = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    function focusBid() {
        if (!autofocus) return;
        numEl.focus({ preventScroll: true });
        numEl.select();
    }

    function select(idx) {
        editing = idx;
        updateChips();
        updateEditor();
        focusBid();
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

    updateChips();
    updateEditor();
    focusBid();
})();
