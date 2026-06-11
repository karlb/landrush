/* Land Rush — gameplay interactions.
 *
 * The board overlay (auction chips, the sold price) is rendered server-side as
 * grid-spanning .gp-slot elements (see field.py Land.label_rect + game.html). This
 * script only updates the current-auction chips as the player edits their bids,
 * and wires the bid editor: field tabs, number field, slider, the
 * committed-vs-money line, and the Next field / Place Bids button.
 *
 * The current lots are the .gp-slot[data-cur] elements, in lot order; their
 * data-land ids tie them to the board's .gp-cell divs.
 */
(function () {
    'use strict';

    var board = document.getElementById('gp-board');
    var form = document.getElementById('bid-form');
    // No editor (spectator view, or a finished game with no current auction):
    // the static server-rendered chips are all we need.
    if (!board || !form) return;

    var slots = Array.prototype.slice.call(board.querySelectorAll('.gp-slot[data-cur]'));
    if (!slots.length) return;
    var chips = slots.map(function (s) { return s.querySelector('.gp-chip'); });
    var amts = chips.map(function (c) { return c.querySelector('.gp-amt'); });

    // each lot's board cells, for selecting by click and the editing pulse
    var cells = Array.prototype.slice.call(board.querySelectorAll('.gp-cell'));
    var lotCells = slots.map(function (s) {
        return cells.filter(function (c) { return c.dataset.land === s.dataset.land; });
    });

    // --- bid state ---
    var hidden = Array.prototype.slice.call(form.querySelectorAll('input[name="bid"]'));
    var bids = hidden.map(function (h) { return parseInt(h.value, 10) || 0; });
    var editing = 0;

    var tabs = Array.prototype.slice.call(document.querySelectorAll('.gp-tab'));
    var tabVals = tabs.map(function (t) { return t.querySelector('.gp-tab-val'); });
    var numEl = document.getElementById('gp-num');
    var rangeEl = document.getElementById('gp-range');
    var money = parseInt(rangeEl.max, 10) || 0;
    var fieldEl = document.getElementById('gp-ed-field');
    var shapes = Array.prototype.slice.call(document.querySelectorAll('#gp-shape svg'));
    var committedWrap = document.getElementById('gp-committed-wrap');
    var committedEl = document.getElementById('gp-committed');
    var overEl = document.getElementById('gp-over');
    var actionEl = document.getElementById('gp-action');
    var savedEl = document.getElementById('gp-saved');
    var submitLabel = actionEl.textContent;

    function total() { return bids.reduce(function (a, b) { return a + b; }, 0); }

    // Refresh chips, tabs, and the editor from the bid state: show entered
    // amounts, highlight the lot being edited, recompute the committed line.
    function update() {
        chips.forEach(function (chip, i) {
            var bid = bids[i];
            chip.classList.toggle('gp-chip--bid', bid > 0);
            chip.classList.toggle('is-active', i === editing);
            amts[i].textContent = bid > 0 ? bid : '';
            tabs[i].classList.toggle('on', i === editing);
            tabs[i].setAttribute('aria-selected', i === editing ? 'true' : 'false');
            tabVals[i].textContent = bid > 0 ? bid : '—';
        });

        fieldEl.textContent = 'Field ' + (editing + 1);
        shapes.forEach(function (s, i) { s.style.display = i === editing ? '' : 'none'; });
        // only rewrite the input when it disagrees (non-digits stripped, value
        // clamped, field switched) so the cursor doesn't jump while typing
        if (numEl.value !== String(bids[editing])) numEl.value = bids[editing];
        rangeEl.value = bids[editing];

        var t = total(), over = Math.max(0, t - money);
        committedEl.textContent = t;
        rangeEl.classList.toggle('warn', over > 0);
        committedWrap.classList.toggle('over', over > 0);
        overEl.hidden = over === 0;
        if (over > 0) overEl.textContent = '−' + over + ' over';

        if (editing === slots.length - 1) {
            actionEl.textContent = submitLabel;
            actionEl.className = 'gp-btn gp-btn--primary';
        } else {
            actionEl.textContent = 'Next field →';
            actionEl.className = 'gp-btn gp-btn--secondary';
        }
    }

    function setBid(v) {
        v = Math.max(0, Math.min(money, v | 0));
        bids[editing] = v;
        hidden[editing].value = v;
        if (savedEl) savedEl.style.display = 'none';
        update();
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
        lotCells[editing].forEach(function (c) { c.classList.remove('gp-editing'); });
        editing = idx;
        lotCells[editing].forEach(function (c) { c.classList.add('gp-editing'); });
        update();
        focusBid();
    }

    // Advance to the next field, or submit when editing the last one.
    function advance() {
        if (editing === slots.length - 1) form.submit();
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

    // On touch, only allow dragging the thumb: a tap on the track would jump
    // the bid there, which is too easy to trigger accidentally while
    // scrolling. Canceling pointerdown blocks the jump but not page scroll.
    var THUMB = 26; // ::-webkit-slider-thumb width in main.css
    rangeEl.addEventListener('pointerdown', function (e) {
        if (e.pointerType !== 'touch') return;
        var rect = rangeEl.getBoundingClientRect();
        var center = rect.left + THUMB / 2 +
            (money ? bids[editing] / money : 0) * (rect.width - THUMB);
        if (Math.abs(e.clientX - center) > THUMB) e.preventDefault();
    });

    tabs.forEach(function (tb, i) { tb.addEventListener('click', function () { select(i); }); });

    lotCells.forEach(function (lc, idx) {
        lc.forEach(function (c) {
            c.addEventListener('click', function () { select(idx); });
            // hovering anywhere in the lot highlights its chip
            c.addEventListener('mouseenter', function () { chips[idx].classList.add('is-hover'); });
            c.addEventListener('mouseleave', function () { chips[idx].classList.remove('is-hover'); });
        });
    });

    actionEl.addEventListener('click', advance);

    select(0);
})();
