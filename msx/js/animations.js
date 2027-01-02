/* Собрано из js-src/animations.js (tools/legacy-build), руками не править: dd0b9253 */
var Animations = (function () {
    'use strict';
    var config = {
        duration: {
            fast: 0.15,
            normal: 0.25,
            slow: 0.4
        },
        ease: {
            bounce: "back.out(1.2)",
            elastic: "elastic.out(1, 0.5)",
            smooth: "power1.out",
            soft: "sine.inOut"
        }
    };
    var DETAIL_FADE = {
        closeShow: 0.2,
        closeHide: 0.16,
        openShow: 0.32,
        openHide: 0.28,
        calmShowMs: 600,
        calmHideMs: 350,
        revealMaxMs: 4000,
        loader: 0.18,
        loaderDelayMs: 160,
        loaderMaxMs: 4000,
        easeOut: 'cubic-bezier(0.22, 0.61, 0.36, 1)',
        easeIn: 'cubic-bezier(0.4, 0, 0.6, 1)',
        easeShade: 'ease-in-out'
    };
    var detailHideTween = null;
    var detailOpening = null;
    var detailRevealTimer = null;
    var detailShadeEl = null;
    var detailShadeWaiters = [];
    var detailShadeGen = 0;
    var detailShadeGuard = null;
    var detailPlainTimer = null;
    var detailLoaderEl = null;
    var detailLoaderShowTimer = null;
    var detailLoaderMaxTimer = null;
    function clearTransform(el) {
        if (!el || !el.style) return;
        el.style.transform = '';
        el.style.translate = '';
        el.style.scale = '';
    }
    function stopFade(el) {
        if (el && el._fadeHandle) el._fadeHandle.kill();
    }
    function fadeElement(el, toOpacity, duration, ease, onComplete) {
        if (!el) return null;
        stopFade(el);
        var finished = false;
        var timer = null;
        function cleanup() {
            if (el.removeEventListener) el.removeEventListener('transitionend', onTransitionEnd, false);
            if (timer) { clearTimeout(timer); timer = null; }
            if (el._fadeHandle === handle) el._fadeHandle = null;
        }
        function finish() {
            if (finished) return;
            finished = true;
            cleanup();
            el.style.transition = '';
            el.style.opacity = String(toOpacity);
            if (onComplete) onComplete();
        }
        function onTransitionEnd(e) {
            if (e.target !== el || e.propertyName !== 'opacity') return;
            finish();
        }
        function atTarget() {
            if (!window.getComputedStyle) return true;
            var now;
            try { now = parseFloat(window.getComputedStyle(el).opacity); } catch (err) { return true; }
            if (isNaN(now)) return true;
            return Math.abs(now - toOpacity) < 0.02;
        }
        var attempts = 0;
        function tick() {
            timer = null;
            if (attempts++ < 3 && !atTarget()) {
                timer = setTimeout(tick, Math.round(duration * 1000) + 150);
                return;
            }
            finish();
        }
        var handle = {
            to: toOpacity,
            kill: function () {
                if (finished) return;
                finished = true;
                var current = null;
                if (window.getComputedStyle) {
                    try { current = window.getComputedStyle(el).opacity; } catch (err) { current = null; }
                }
                if (current !== null && current !== '') el.style.opacity = current;
                el.style.transition = '';
                cleanup();
            }
        };
        el._fadeHandle = handle;
        if (window.getComputedStyle) window.getComputedStyle(el).opacity;
        else void el.offsetWidth;
        el.style.transition = 'opacity ' + duration + 's ' + (ease || 'ease');
        el.style.opacity = String(toOpacity);
        if (el.addEventListener) el.addEventListener('transitionend', onTransitionEnd, false);
        timer = setTimeout(tick, Math.round(duration * 1000) + 150);
        return handle;
    }
    function getDetailLoader(create) {
        if (detailLoaderEl && detailLoaderEl.parentNode) return detailLoaderEl;
        if (!create) return null;
        var host = document.body || getEl('detail-view');
        if (!host) return null;
        detailLoaderEl = document.createElement('div');
        detailLoaderEl.id = 'detail-loading';
        detailLoaderEl.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;' +
            'display:none;flex-direction:column;align-items:center;justify-content:center;' +
            'background:rgba(0,0,0,0.75);z-index:120;opacity:0;pointer-events:none;';
        detailLoaderEl.innerHTML = '<div class="loading-spinner"></div>';
        host.appendChild(detailLoaderEl);
        return detailLoaderEl;
    }
    function getDetailShade(create) {
        if (detailShadeEl && detailShadeEl.parentNode) return detailShadeEl;
        if (!create) return null;
        var host = document.body || getEl('detail-view');
        if (!host) return null;
        detailShadeEl = document.createElement('div');
        detailShadeEl.id = 'detail-swap-shade';
        detailShadeEl.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;' +
            'background:#000;z-index:101;display:none;opacity:0;pointer-events:none;';
        host.appendChild(detailShadeEl);
        return detailShadeEl;
    }
    function isDetailShadeClosed() {
        var el = getDetailShade(false);
        return !!el && el.style.display !== 'none' && !el._fadeHandle && parseFloat(el.style.opacity) === 1;
    }
    function guardDetailShade() {
        if (detailShadeGuard) clearTimeout(detailShadeGuard);
        detailShadeGuard = setTimeout(function () {
            detailShadeGuard = null;
            if (!detailOpening && !detailHideTween && isDetailShadeClosed()) dropDetailShade();
        }, DETAIL_FADE.revealMaxMs + 1000);
    }
    function closeDetailShade(duration, done) {
        detailShadeGen++;
        if (isDetailShadeClosed()) { if (done) done(); return; }
        var el = getDetailShade(true);
        if (!el) { if (done) done(); return; }
        if (done) detailShadeWaiters.push(done);
        if (el._fadeHandle && el._fadeHandle.to === 1) return;
        guardDetailShade();
        if (el.style.display === 'none') { el.style.opacity = '0'; el.style.display = 'block'; }
        fadeElement(el, 1, duration, DETAIL_FADE.easeShade, function () {
            var list = detailShadeWaiters;
            detailShadeWaiters = [];
            for (var i = 0; i < list.length; i++) list[i]();
        });
    }
    function openDetailShade(duration, maxWaitMs, isReady, done) {
        var el = getDetailShade(false);
        if (!el || el.style.display === 'none') { if (done) done(); return; }
        var gen = ++detailShadeGen;
        stopFade(el);
        if (parseFloat(el.style.opacity) > 0.99) el.style.opacity = '0.99';
        whenFramesCalm(maxWaitMs, isReady, function () {
            if (gen !== detailShadeGen) return;
            fadeElement(el, 0, duration, DETAIL_FADE.easeShade, function () {
                el.style.display = 'none';
                if (done) done();
            });
        });
    }
    function whenFramesCalm(maxMs, isReady, cb) {
        var finished = false, last = 0, even = 0;
        function finish() {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            cb();
        }
        var timer = setTimeout(finish, maxMs);
        if (typeof requestAnimationFrame !== 'function') return;
        requestAnimationFrame(function frame(t) {
            if (finished) return;
            if (last) even = (t - last < 24) ? even + 1 : 0;
            last = t;
            if (even >= 2 && (!isReady || isReady())) { finish(); return; }
            requestAnimationFrame(frame);
        });
    }
    function raiseDetailShade() {
        var el = getDetailShade(true);
        if (!el) return;
        detailShadeGen++;
        stopFade(el);
        el.style.transition = '';
        el.style.opacity = '1';
        el.style.display = 'block';
        guardDetailShade();
    }
    function dropDetailShade() {
        detailShadeGen++;
        detailShadeWaiters = [];
        detailOpening = null;
        clearDetailRevealTimer();
        var el = getDetailShade(false);
        if (!el) return;
        stopFade(el);
        el.style.transition = '';
        el.style.opacity = '0';
        el.style.display = 'none';
    }
    function clearDetailLoaderTimers() {
        if (detailLoaderShowTimer) {
            clearTimeout(detailLoaderShowTimer);
            detailLoaderShowTimer = null;
        }
        if (detailLoaderMaxTimer) {
            clearTimeout(detailLoaderMaxTimer);
            detailLoaderMaxTimer = null;
        }
    }
    function showDetailLoading() {
        clearDetailLoaderTimers();
        detailLoaderShowTimer = setTimeout(function () {
            detailLoaderShowTimer = null;
            var el = getDetailLoader(true);
            if (!el) return;
            el.style.display = 'flex';
            fadeElement(el, 1, DETAIL_FADE.loader, DETAIL_FADE.easeOut);
        }, DETAIL_FADE.loaderDelayMs);
        detailLoaderMaxTimer = setTimeout(function () {
            detailLoaderMaxTimer = null;
            hideDetailLoading();
        }, DETAIL_FADE.loaderMaxMs);
    }
    function hideDetailLoading(immediate) {
        clearDetailLoaderTimers();
        var el = getDetailLoader(false);
        if (!el) return;
        if (immediate) {
            stopFade(el);
            el.style.transition = '';
            el.style.opacity = '0';
            el.style.display = 'none';
            return;
        }
        fadeElement(el, 0, DETAIL_FADE.loader, DETAIL_FADE.easeIn, function () {
            el.style.display = 'none';
        });
    }
    function cancelDetailHide(detailView) {
        if (detailHideTween) {
            if (typeof detailHideTween.kill === 'function') detailHideTween.kill();
            detailHideTween = null;
        }
        if (detailView) stopFade(detailView);
        if (detailView && detailView.dataset) delete detailView.dataset.hiding;
    }
    function finishDetailHide(detailView, keepContent) {
        clearDetailEnter(detailView);
        detailView.style.display = 'none';
        detailView.style.pointerEvents = 'none';
        if (detailView.dataset) delete detailView.dataset.hiding;
        detailView.style.transition = '';
        detailView.style.opacity = '1';
        clearTransform(detailView);
        var keptTorrentCard = !!(detailView.dataset && detailView.dataset.torrentHash &&
            detailView.classList.contains('torrent-detail-mode'));
        if (!keepContent && !keptTorrentCard && typeof window.resetDetailBackground === 'function') {
            try { window.resetDetailBackground(); } catch (e) { }
        }
    }
    var DETAIL_PLAIN_MS = 1500;
    function beginDetailEnter(detailView) {
        clearDetailEnter(detailView);
        detailView.classList.add('detail-entering');
    }
    function clearDetailEnter(detailView) {
        if (detailPlainTimer) { clearTimeout(detailPlainTimer); detailPlainTimer = null; }
        if (detailView) { detailView.classList.remove('detail-entering'); detailView.classList.remove('detail-plain'); }
    }
    function clearDetailRevealTimer() {
        if (detailRevealTimer) {
            clearTimeout(detailRevealTimer);
            detailRevealTimer = null;
        }
    }
    function isDetailBackdropShown() {
        var box = getEl('catalog-detail-backdrop');
        return !box || !box.classList.contains('hidden');
    }
    function tryRevealDetail() {
        var o = detailOpening;
        if (!o || !o.ready || !o.closed || o.warming) return;
        o.warming = true;
        clearDetailRevealTimer();
        var detailView = getEl('detail-view');
        var plain = false;
        function passVeil() {
            if (plain || !detailView || !isDetailBackdropShown()) return plain;
            plain = true;
            detailView.classList.add('detail-plain');
            detailPlainTimer = setTimeout(function () {
                detailPlainTimer = null;
                detailView.classList.remove('detail-plain');
            }, DETAIL_PLAIN_MS);
            return true;
        }
        passVeil();
        if (detailView) detailView.classList.remove('detail-entering');
        openDetailShade(DETAIL_FADE.openShow, DETAIL_FADE.calmShowMs, passVeil, function () {
            if (detailOpening === o) detailOpening = null;
        });
    }
    function beginDetailSwap() {
        var detailView = getEl('detail-view');
        if (detailOpening && !detailOpening.warming) return Promise.resolve(false);
        if (!detailView || isElementHidden(detailView) || detailView.style.display !== 'block') {
            if (isDetailShadeClosed() || typeof requestAnimationFrame !== 'function' || document.hidden) {
                return Promise.resolve(false);
            }
            closeDetailShade(DETAIL_FADE.closeShow);
            return new Promise(function (resolve) {
                requestAnimationFrame(function () {
                    requestAnimationFrame(function () { resolve(false); });
                });
            });
        }
        var titleEl = getEl('detail-title-text');
        if (titleEl && !String(titleEl.textContent || '').trim()) {
            raiseDetailShade();
            return Promise.resolve(false);
        }
        cancelDetailHide(detailView);
        detailOpening = null;
        hideDetailLoading(true);
        detailView.style.pointerEvents = 'none';
        return new Promise(function (resolve) {
            closeDetailShade(DETAIL_FADE.closeHide, function () { resolve(true); });
        });
    }
    function animateDetailShow() {
        var detailView = getEl('detail-view');
        if (!detailView) return null;
        cancelDetailHide(detailView);
        detailView.style.display = 'block';
        detailView.style.zIndex = '100';
        detailView.style.pointerEvents = 'auto';
        detailView.style.visibility = '';
        clearTransform(detailView);
        detailView.style.backgroundColor = 'rgb(0, 0, 0)';
        detailView.style.transition = '';
        detailView.style.opacity = isDetailShadeClosed() ? '1' : '0';
        beginDetailEnter(detailView);
        showDetailLoading();
        var o = detailOpening = { ready: false, closed: false, warming: false };
        clearDetailRevealTimer();
        detailRevealTimer = setTimeout(function () {
            detailRevealTimer = null;
            o.ready = true;
            tryRevealDetail();
        }, DETAIL_FADE.revealMaxMs);
        closeDetailShade(DETAIL_FADE.closeShow, function () {
            if (detailOpening !== o) return;
            detailView.style.opacity = '1';
            o.closed = true;
            tryRevealDetail();
        });
        return null;
    }
    function detailContentReady() {
        hideDetailLoading();
        if (detailOpening) { detailOpening.ready = true; tryRevealDetail(); return; }
        var detailView = getEl('detail-view');
        if (!detailView || detailView.style.display === 'none' || detailHideTween) return;
        clearDetailEnter(detailView);
        detailView.style.transition = '';
        detailView.style.opacity = '1';
    }
    function ensureDetailVisible() {
        var detailView = getEl('detail-view');
        if (!detailView) return null;
        cancelDetailHide(detailView);
        hideDetailLoading(true);
        dropDetailShade();
        clearDetailEnter(detailView);
        detailView.style.display = 'block';
        detailView.style.zIndex = '100';
        detailView.style.pointerEvents = 'auto';
        detailView.style.visibility = '';
        clearTransform(detailView);
        detailView.style.transition = '';
        detailView.style.opacity = '1';
        return detailView;
    }
    function animateDetailHide(onDone, opts) {
        if (window.HomeScreen && typeof HomeScreen.uncover === 'function') HomeScreen.uncover();
        var keepContent = !!(opts && opts.keepContent);
        var detailView = getEl('detail-view');
        if (!detailView) {
            if (onDone) onDone();
            return null;
        }
        hideDetailLoading(true);
        if (detailHideTween) return detailHideTween;
        detailOpening = null;
        clearDetailRevealTimer();
        if (detailView.style.display === 'none' || !detailView.style.display) {
            finishDetailHide(detailView, keepContent);
            if (onDone) onDone();
            return null;
        }
        detailView.dataset.hiding = '1';
        detailView.style.pointerEvents = 'none';
        var tween = detailHideTween = { kill: function () { if (detailHideTween === tween) detailHideTween = null; } };
        closeDetailShade(DETAIL_FADE.closeHide, function () {
            if (detailHideTween !== tween) return;
            detailHideTween = null;
            finishDetailHide(detailView, keepContent);
            if (onDone) onDone();
            openDetailShade(DETAIL_FADE.openHide, DETAIL_FADE.calmHideMs);
        });
        return tween;
    }
    var UI_FADE = {
        screen: 0.44,
        overlay: 0.24,
        contentOut: 0.30,
        content: 0.42
    };
    function isElementHidden(el) {
        if (!el) return true;
        if (el.hidden) return true;
        if (el.classList && el.classList.contains('hidden')) return true;
        if (el.style.display === 'none') return true;
        return false;
    }
    var CONTENT_ENTER_MS = 750;
    var CONTENT_ENTER_MAX_MS = 4000;
    function clearContentEnter(el) {
        if (!el) return;
        el._enterGen = (el._enterGen || 0) + 1;
        if (el._enterTimer) { clearTimeout(el._enterTimer); el._enterTimer = null; }
        el.classList.remove('content-entering');
        el.classList.remove('content-enter');
    }
    function beginContentEnter(el) {
        if (!el) return;
        clearContentEnter(el);
        el.classList.add('content-entering');
        var gen = el._enterGen;
        el._enterTimer = setTimeout(function () {
            el._enterTimer = null;
            if (gen === el._enterGen) playContentEnter(el);
        }, CONTENT_ENTER_MAX_MS);
    }
    function playContentEnter(el) {
        if (!el || !el.classList.contains('content-entering')) return;
        if (el._enterTimer) { clearTimeout(el._enterTimer); el._enterTimer = null; }
        if (typeof requestAnimationFrame !== 'function') { el.classList.remove('content-entering'); return; }
        var gen = el._enterGen;
        requestAnimationFrame(function () {
            requestAnimationFrame(function () {
                if (gen !== el._enterGen || !el.classList.contains('content-entering')) return;
                el.classList.remove('content-entering');
                el.classList.add('content-enter');
                el._enterTimer = setTimeout(function () {
                    el._enterTimer = null;
                    el.classList.remove('content-enter');
                }, CONTENT_ENTER_MS);
            });
        });
    }
    function resetFade(el) {
        if (!el) return;
        stopFade(el);
        el.style.transition = '';
        el.style.opacity = '';
        if (el.dataset) delete el.dataset.hiding;
    }
    function fadeIn(el, options) {
        if (!el) return null;
        options = options || {};
        if (!options.onDone && el._fadeHandle && el._fadeHandle.to === 1) return el._fadeHandle;
        var wasHidden = isElementHidden(el);
        stopFade(el);
        if (el.dataset) delete el.dataset.hiding;
        if (el.classList) el.classList.remove('hidden');
        if (el.hidden) el.hidden = false;
        if (typeof options.display === 'string') el.style.display = options.display;
        var from = 0;
        if (!wasHidden && window.getComputedStyle) {
            try { from = parseFloat(getComputedStyle(el).opacity); } catch (err) { from = 1; }
            if (isNaN(from)) from = 1;
        }
        if (from >= 0.999) {
            el.style.transition = '';
            el.style.opacity = '';
            if (options.onDone) options.onDone();
            return null;
        }
        el.style.transition = '';
        el.style.opacity = String(from);
        var duration = typeof options.duration === 'number' ? options.duration : UI_FADE.screen;
        var ease = options.ease || DETAIL_FADE.easeOut;
        var done = function () {
            el.style.opacity = '';
            if (options.onDone) options.onDone();
        };
        if (!options.startAfterLayout || typeof requestAnimationFrame !== 'function') {
            return fadeElement(el, 1, duration, ease, done);
        }
        var pending = {
            to: 1,
            done: false,
            raf: 0,
            timer: null,
            kill: function () { pending.stop(); }
        };
        pending.stop = function () {
            if (pending.done) return false;
            pending.done = true;
            if (pending.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(pending.raf);
            pending.raf = 0;
            if (pending.timer) { clearTimeout(pending.timer); pending.timer = null; }
            if (el._fadeHandle === pending) el._fadeHandle = null;
            return true;
        };
        el._fadeHandle = pending;
        function start() {
            if (!pending.stop()) return;
            fadeElement(el, 1, duration, ease, done);
        }
        pending.timer = setTimeout(start, 250);
        pending.raf = requestAnimationFrame(function () {
            pending.raf = requestAnimationFrame(start);
        });
        return pending;
    }
    function fadeOut(el, options) {
        options = options || {};
        function applyHidden() {
            if (!el) return;
            if (typeof options.display === 'string') el.style.display = options.display;
            if (options.addHidden && el.classList) el.classList.add('hidden');
            if (options.hiddenAttr) el.hidden = true;
            el.style.transition = '';
            if (!options.keepFaded) el.style.opacity = '';
            if (el.dataset) delete el.dataset.hiding;
        }
        if (!el || isElementHidden(el)) {
            if (el) { stopFade(el); applyHidden(); }
            if (options.onDone) options.onDone();
            return null;
        }
        if (el.dataset) el.dataset.hiding = '1';
        var duration = typeof options.duration === 'number' ? options.duration : UI_FADE.screen;
        return fadeElement(el, 0, duration, options.ease || DETAIL_FADE.easeIn, function () {
            applyHidden();
            if (options.onDone) options.onDone();
        });
    }
    function animateControlsShow() {
        var controls = getEl('controls-container');
        if (!controls) return;
        controls.classList.add('controls-anim');
        controls.classList.add('controls-anim-hidden');
        void controls.offsetWidth;
        controls.classList.remove('controls-anim-hidden');
    }
    function animateControlsHide() {
        var controls = getEl('controls-container');
        if (!controls) return;
        controls.classList.add('controls-anim');
        controls.classList.add('controls-anim-hidden');
    }
    function isElementInView(element, container) {
        if (!element) return false;
        var elRect = element.getBoundingClientRect();
        var containerRect = (container === window || !container)
            ? { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth }
            : container.getBoundingClientRect();
        if (elRect.top < containerRect.top || elRect.bottom > containerRect.bottom) return false;
        if (canScrollX(container)) {
            if (elRect.left < containerRect.left || elRect.right > containerRect.right) return false;
        }
        return true;
    }
    function canScrollX(el) {
        return !!el && el !== window && el.scrollWidth > el.clientWidth + 1;
    }
    function canScrollY(el) {
        return !!el && el !== window && el.scrollHeight > el.clientHeight + 1;
    }
    var scrollTweens = [];
    var scrollTweenRaf = 0;
    var scrollTweenFrameAt = 0;
    function scrollTweenIndex(container) {
        for (var i = 0; i < scrollTweens.length; i++) {
            if (scrollTweens[i].el === container) return i;
        }
        return -1;
    }
    function stopScrollTween(container) {
        var i = scrollTweenIndex(container);
        if (i !== -1) scrollTweens.splice(i, 1);
    }
    function isScrollTweening(container) {
        if (container && container._txTrack) return Date.now() < (container._txUntil || 0);
        if (container && container._flipEl && Date.now() < (container._flipUntil || 0)) return true;
        var i = scrollTweenIndex(container);
        return i !== -1 && Date.now() < scrollTweens[i].endAt;
    }
    function easeScroll(t, p) {
        if (t.ease === 'sine.inOut') return (1 - Math.cos(Math.PI * p)) / 2;
        if (t.ease === 'hermite') return (p * p * p - 2 * p * p + p) * t.m0 + (3 * p * p - 2 * p * p * p);
        return p;
    }
    function easeSlope(t, p) {
        if (t.ease === 'sine.inOut') return Math.PI / 2 * Math.sin(Math.PI * p);
        if (t.ease === 'hermite') return (3 * p * p - 4 * p + 1) * t.m0 + (6 * p - 6 * p * p);
        return 1;
    }
    function scrollTweenVelocity(t, name) {
        if (!t || !t.start || !(t.p < 1)) return 0;
        for (var j = 0; j < t.props.length; j++) {
            var pr = t.props[j];
            if (pr.name === name) return (pr.to - pr.from) * easeSlope(t, t.p || 0) / t.dur;
        }
        return 0;
    }
    function scrollTweenStep(now) {
        scrollTweenRaf = 0;
        scrollTweenFrameAt = now;
        for (var i = scrollTweens.length - 1; i >= 0; i--) {
            var t = scrollTweens[i];
            if (!t.start) { t.start = now; continue; }
            var p = (now - t.start) / t.dur;
            if (p > 1) p = 1;
            t.p = p;
            if (p < 1) p = easeScroll(t, p);
            for (var j = 0; j < t.props.length; j++) {
                var pr = t.props[j];
                t.el[pr.name] = (p === 1) ? pr.to : (pr.from + (pr.to - pr.from) * p);
            }
            if (p === 1 || !t.el.isConnected) scrollTweens.splice(i, 1);
        }
        if (scrollTweens.length) scrollTweenRaf = requestAnimationFrame(scrollTweenStep);
    }
    function tweenScroll(container, vars, options) {
        if (!container || !vars) return;
        options = options || {};
        var duration = typeof options.duration === 'number' ? options.duration : 0.3;
        var hasTop = typeof vars.scrollTop === 'number';
        var hasLeft = typeof vars.scrollLeft === 'number';
        if (!hasTop && !hasLeft) return;
        var oldIdx = scrollTweenIndex(container);
        var wasMoving = oldIdx !== -1 && scrollTweenFrameAt > 0 &&
            window.performance && performance.now() - scrollTweenFrameAt < 100;
        var oldTween = wasMoving ? scrollTweens[oldIdx] : null;
        stopScrollTween(container);
        if (duration <= 0 || typeof requestAnimationFrame !== 'function') {
            if (hasTop) {
                container.scrollTop = vars.scrollTop;
                container._navPendTop = null;
                container._navPendTopUntil = 0;
            }
            if (hasLeft) container.scrollLeft = vars.scrollLeft;
            return;
        }
        var props = [];
        if (hasTop) props.push({ name: 'scrollTop', from: container.scrollTop, to: vars.scrollTop });
        if (hasLeft) props.push({ name: 'scrollLeft', from: container.scrollLeft, to: vars.scrollLeft });
        var ease = options.ease === 'sine.inOut' ? 'sine.inOut' : null;
        var m0 = 0;
        if (ease && oldTween) {
            var dist = props[0].to - props[0].from;
            var v0 = scrollTweenVelocity(oldTween, props[0].name);
            if (dist && v0 * dist > 0) {
                ease = 'hermite';
                m0 = v0 * duration * 1000 / dist;
                if (m0 > 3) { duration = duration * 3 / m0; m0 = 3; }
            }
        }
        if (hasTop) {
            container._navPendTop = vars.scrollTop;
            container._navPendTopUntil = Date.now() + Math.round(duration * 1000) + 50;
        }
        scrollTweens.push({
            el: container,
            props: props,
            start: (wasMoving && scrollTweenFrameAt) ? scrollTweenFrameAt : 0,
            dur: duration * 1000,
            ease: ease,
            m0: m0,
            endAt: Date.now() + Math.round(duration * 1000) + 50
        });
        if (!scrollTweenRaf) scrollTweenRaf = requestAnimationFrame(scrollTweenStep);
    }
    function scrollToIfNotVisible(element, container, options) {
        if (!element) return;
        if (isElementInView(element, container)) {
            return;
        }
        options = options || {};
        var duration = typeof options.duration === 'number' ? options.duration : 0.15;
        var ease = options.ease || "power1.out";
        var offset = options.offset || 10;
        var direction = options.direction || null;
        var targetContainer = container || window;
        if (targetContainer !== window && targetContainer.scrollTop !== undefined) {
            var rect = element.getBoundingClientRect();
            var containerRect = targetContainer.getBoundingClientRect();
            var vars = {};
            if (canScrollY(targetContainer)) {
                var targetTop;
                if (direction === 'down') {
                    targetTop = targetContainer.scrollTop + (rect.bottom - containerRect.bottom) + offset;
                } else if (direction === 'up') {
                    targetTop = targetContainer.scrollTop + (rect.top - containerRect.top) - offset;
                } else {
                    targetTop = targetContainer.scrollTop + (rect.bottom - containerRect.bottom) + offset;
                }
                vars.scrollTop = Math.max(0, Math.min(targetContainer.scrollHeight - containerRect.height, targetTop));
            }
            if (canScrollX(targetContainer)) {
                var targetLeft;
                if (direction === 'left') {
                    targetLeft = targetContainer.scrollLeft + (rect.left - containerRect.left) - offset;
                } else if (direction === 'right') {
                    targetLeft = targetContainer.scrollLeft + (rect.right - containerRect.right) + offset;
                } else {
                    targetLeft = targetContainer.scrollLeft + (rect.left - containerRect.left)
                        - (containerRect.width / 2) + (rect.width / 2);
                }
                vars.scrollLeft = Math.max(0, Math.min(targetContainer.scrollWidth - containerRect.width, targetLeft));
            }
            tweenScroll(targetContainer, vars, { duration: duration, ease: ease });
        } else {
            var targetY;
            if (direction === 'down') {
                targetY = window.scrollY + (element.getBoundingClientRect().bottom - window.innerHeight) + offset;
            } else if (direction === 'up') {
                targetY = window.scrollY + element.getBoundingClientRect().top - offset;
            } else {
                targetY = window.scrollY + (element.getBoundingClientRect().bottom - window.innerHeight) + offset;
            }
            targetY = Math.max(0, targetY);
            var root = document.scrollingElement || document.documentElement;
            if (root) tweenScroll(root, { scrollTop: targetY }, { duration: duration, ease: ease });
            else window.scrollTo(0, targetY);
        }
    }
    return {
        init: function () { },
        animateDetailShow: animateDetailShow,
        beginDetailSwap: beginDetailSwap,
        dropDetailShade: dropDetailShade,
        raiseDetailShade: raiseDetailShade,
        animateDetailHide: animateDetailHide,
        ensureDetailVisible: ensureDetailVisible,
        detailContentReady: detailContentReady,
        showDetailLoading: showDetailLoading,
        hideDetailLoading: hideDetailLoading,
        fadeIn: fadeIn,
        beginContentEnter: beginContentEnter,
        playContentEnter: playContentEnter,
        clearContentEnter: clearContentEnter,
        fadeOut: fadeOut,
        resetFade: resetFade,
        UI_FADE: UI_FADE,
        animateControlsShow: animateControlsShow,
        animateControlsHide: animateControlsHide,
        isElementInView: isElementInView,
        scrollToIfNotVisible: scrollToIfNotVisible,
        tweenScroll: tweenScroll,
        isScrollTweening: isScrollTweening,
        stopScrollTween: stopScrollTween,
        config: config
    };
})();
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
        Animations.init();
    });
} else {
    Animations.init();
}
window.Animations = Animations;
