(function (global) {
    "use strict";

    var SESSION_AFFILIATE_KEY = "da_affiliate_id";
    var LOCAL_AFFILIATE_KEY = "da_affiliate_referral_v1";
    var SESSION_UTM_KEY = "da_utm_params_v1";
    var SESSION_OFFER_KEY = "da_offer_code";
    var SESSION_SCROLL_KEY = "da_scroll_milestones_v1";
    var AFFILIATE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days (Gumroad direct-affiliate window)
    var UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content"];
    var SCROLL_MILESTONES = [25, 50, 75, 100];
    var OPTION_TIER_MAP = {
        "kEZSNuzhqK1FNueNN60-zQ==": "single",
        "PwaAyt8RLCdkkJylJ-JaAA==": "team",
        "JXOK8evYbthGcM9Fe3exfg==": "studio"
    };

    function safeStorageGet(storageObj, key) {
        try {
            return storageObj ? (storageObj.getItem(key) || "") : "";
        } catch (_e) {
            return "";
        }
    }

    function safeStorageSet(storageObj, key, val) {
        try {
            if (storageObj) storageObj.setItem(key, val);
        } catch (_e) { }
    }

    function safeStorageRemove(storageObj, key) {
        try {
            if (storageObj) storageObj.removeItem(key);
        } catch (_e) { }
    }

    function normalizeAffiliateId(rawVal) {
        if (!rawVal) return "";
        var trimmed = String(rawVal).trim();
        if (!trimmed) return "";
        var pathMatch = trimmed.match(/\/a\/([A-Za-z0-9_-]+)/);
        if (pathMatch && pathMatch[1]) return pathMatch[1];
        var cleanMatch = trimmed.match(/^[A-Za-z0-9_-]{1,64}$/);
        return cleanMatch ? cleanMatch[0] : "";
    }

    function sanitizeToken(rawVal) {
        if (!rawVal) return "";
        var trimmed = String(rawVal).trim();
        if (!trimmed || trimmed.length > 128) return "";
        return trimmed;
    }

    function readStoredAffiliateId() {
        var now = Date.now();
        var rawLocal = safeStorageGet(global.localStorage, LOCAL_AFFILIATE_KEY);
        if (rawLocal) {
            try {
                var parsed = JSON.parse(rawLocal);
                if (parsed && parsed.id && Number(parsed.expiresAt) > now) {
                    var valid = normalizeAffiliateId(parsed.id);
                    if (valid) return valid;
                } else {
                    safeStorageRemove(global.localStorage, LOCAL_AFFILIATE_KEY);
                }
            } catch (_eParse) { }
        }
        return normalizeAffiliateId(safeStorageGet(global.sessionStorage, SESSION_AFFILIATE_KEY));
    }

    function writeStoredAffiliateId(id) {
        var clean = normalizeAffiliateId(id);
        if (!clean) return;
        safeStorageSet(
            global.localStorage,
            LOCAL_AFFILIATE_KEY,
            JSON.stringify({ id: clean, expiresAt: Date.now() + AFFILIATE_TTL_MS })
        );
        safeStorageSet(global.sessionStorage, SESSION_AFFILIATE_KEY, clean);
    }

    function readStoredUtmParams() {
        var raw = safeStorageGet(global.sessionStorage, SESSION_UTM_KEY);
        if (!raw) return {};
        try {
            var obj = JSON.parse(raw);
            return (obj && typeof obj === "object" && !Array.isArray(obj)) ? obj : {};
        } catch (_eUtm) {
            return {};
        }
    }

    function writeStoredUtmParams(nextUtm) {
        var merged = readStoredUtmParams();
        var changed = false;
        for (var i = 0; i < UTM_KEYS.length; i++) {
            var k = UTM_KEYS[i];
            if (nextUtm[k]) {
                merged[k] = nextUtm[k];
                changed = true;
            }
        }
        if (changed) {
            safeStorageSet(global.sessionStorage, SESSION_UTM_KEY, JSON.stringify(merged));
        }
        return merged;
    }

    function readStoredOfferCode() {
        return safeStorageGet(global.sessionStorage, SESSION_OFFER_KEY);
    }

    function writeStoredOfferCode(code) {
        var clean = sanitizeToken(code);
        if (clean && /^[A-Za-z0-9_-]{1,64}$/.test(clean)) {
            safeStorageSet(global.sessionStorage, SESSION_OFFER_KEY, clean);
        }
    }

    function parseTrackingFromSearch(searchStr) {
        var out = { affiliateId: "", offerCode: "", utms: {} };
        if (!searchStr || typeof URLSearchParams !== "function") return out;
        try {
            var q = searchStr.charAt(0) === "?" ? searchStr.slice(1) : searchStr;
            var params = new URLSearchParams(q);
            var rawAff = params.get("affiliate_id") || params.get("a") || params.get("ref") || "";
            out.affiliateId = normalizeAffiliateId(rawAff);
            var rawOffer = params.get("offer_code") || "";
            if (/^[A-Za-z0-9_-]{1,64}$/.test(rawOffer.trim())) {
                out.offerCode = rawOffer.trim();
            }
            for (var i = 0; i < UTM_KEYS.length; i++) {
                var k = UTM_KEYS[i];
                var v = sanitizeToken(params.get(k));
                if (v) out.utms[k] = v;
            }
        } catch (_eParams) { }
        return out;
    }

    function captureTrackingFromLocation() {
        var found = parseTrackingFromSearch((global.location && global.location.search) || "");
        if (global.location && global.location.hash && global.location.hash.indexOf("?") !== -1) {
            var hashFound = parseTrackingFromSearch(global.location.hash.slice(global.location.hash.indexOf("?")));
            if (!found.affiliateId) found.affiliateId = hashFound.affiliateId;
            if (!found.offerCode) found.offerCode = hashFound.offerCode;
            for (var hi = 0; hi < UTM_KEYS.length; hi++) {
                var hk = UTM_KEYS[hi];
                if (!found.utms[hk] && hashFound.utms[hk]) found.utms[hk] = hashFound.utms[hk];
            }
        }
        var utms = writeStoredUtmParams(found.utms);
        if (found.offerCode) writeStoredOfferCode(found.offerCode);
        if (found.affiliateId) {
            writeStoredAffiliateId(found.affiliateId);
        } else {
            var storedAff = readStoredAffiliateId();
            if (storedAff && !safeStorageGet(global.sessionStorage, SESSION_AFFILIATE_KEY)) {
                safeStorageSet(global.sessionStorage, SESSION_AFFILIATE_KEY, storedAff);
            }
        }
        return {
            affiliateId: readStoredAffiliateId(),
            offerCode: readStoredOfferCode(),
            utms: utms
        };
    }

    function isGumroadShortHost(hostname) {
        var host = String(hostname || "").toLowerCase().replace(/\.$/, "");
        return host === "gum.co";
    }

    function isGumroadHostname(hostname) {
        var host = String(hostname || "").toLowerCase().replace(/\.$/, "");
        return host === "gumroad.com" || host.slice(-12) === ".gumroad.com" || isGumroadShortHost(host);
    }

    function isGumroadProductUrl(rawUrl) {
        if (!rawUrl) return false;
        var trimmed = String(rawUrl).trim();
        if (!trimmed || trimmed.charAt(0) === "#") return false;
        try {
            var parsed = new URL(trimmed, (global.location && global.location.href) || "https://example.com");
            if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || !isGumroadHostname(parsed.hostname)) {
                return false;
            }
            if (isGumroadShortHost(parsed.hostname)) return true;
            return parsed.pathname.indexOf("/l/") === 0 || /^\/a\/[^/]+\/[^/]+\/?$/.test(parsed.pathname);
        } catch (_eUrl) {
            return false;
        }
    }

    function appendTrackingToGumroadUrl(rawUrl, stateOverride) {
        if (!rawUrl) return rawUrl;
        var state = stateOverride || captureTrackingFromLocation();
        var hasAnyUtm = false;
        for (var u = 0; u < UTM_KEYS.length; u++) {
            if (state.utms && state.utms[UTM_KEYS[u]]) {
                hasAnyUtm = true;
                break;
            }
        }
        if (!state.affiliateId && !state.offerCode && !hasAnyUtm) return rawUrl;
        var trimmed = String(rawUrl).trim();
        if (!trimmed || trimmed.charAt(0) === "#") return rawUrl;
        try {
            var parsed = new URL(trimmed, (global.location && global.location.href) || "https://example.com");
            if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || !isGumroadHostname(parsed.hostname)) {
                return rawUrl;
            }
            var affId = state.affiliateId;
            if (!isGumroadShortHost(parsed.hostname)) {
                var affPath = /^\/a\/([^/]+)\/([^/]+)\/?$/.exec(parsed.pathname);
                if (affPath && affPath[1] && affPath[2]) {
                    parsed.pathname = "/l/" + affPath[2];
                    if (!affId) affId = normalizeAffiliateId(affPath[1]);
                }
                if (parsed.pathname.indexOf("/l/") !== 0) {
                    return rawUrl;
                }
            }
            if (affId) {
                parsed.searchParams.set("affiliate_id", affId);
            }
            if (state.offerCode && !parsed.searchParams.get("offer_code")) {
                parsed.searchParams.set("offer_code", state.offerCode);
            }
            for (var kIdx = 0; kIdx < UTM_KEYS.length; kIdx++) {
                var key = UTM_KEYS[kIdx];
                if (state.utms && state.utms[key]) {
                    parsed.searchParams.set(key, state.utms[key]);
                }
            }
            return parsed.toString();
        } catch (_eUrl) {
            return rawUrl;
        }
    }

    function applyTrackingToElement(el, state) {
        if (!el || typeof el.getAttribute !== "function") return;
        if (typeof el.closest === "function" && el.closest("[data-gumroad-ignore='true']")) return;
        var attr = el.tagName === "IFRAME" ? "src" : "href";
        var cur = el.getAttribute(attr);
        if (!cur) return;
        var lower = cur.toLowerCase();
        if (lower.indexOf("gumroad.com") === -1 && lower.indexOf("gum.co") === -1) return;
        var next = appendTrackingToGumroadUrl(cur, state);
        if (next && next !== cur) {
            el.setAttribute(attr, next);
        }
    }

    function syncAllGumroadLinks() {
        var state = captureTrackingFromLocation();
        var els = document.querySelectorAll('a[href*="gumroad.com"], a[href*="gum.co"], iframe[src*="gumroad.com"], iframe[src*="gum.co"]');
        for (var i = 0; i < els.length; i++) {
            applyTrackingToElement(els[i], state);
        }
    }

    function track(eventName, props) {
        try {
            if (!eventName || !global.umami || typeof global.umami.track !== "function") {
                return false;
            }
            if (props && typeof props === "object") {
                global.umami.track(eventName, props);
            } else {
                global.umami.track(eventName);
            }
            return true;
        } catch (_eTrack) {
            return false;
        }
    }

    function cleanLabel(el) {
        if (!el) return "";
        var aria = el.getAttribute && el.getAttribute("aria-label");
        var txt = (el.textContent || aria || "").replace(/\s+/g, " ").trim();
        return txt.slice(0, 120);
    }

    function resolveGumroadTier(linkEl, href) {
        var tier = linkEl && linkEl.getAttribute("data-da-price-tier");
        if (tier) return tier;
        if (linkEl && linkEl.id === "daGumroadBtn") {
            var sel = document.getElementById("daLicenseSelect");
            if (sel && sel.value) return sel.value;
        }
        try {
            var u = new URL(href, (global.location && global.location.href) || "https://example.com");
            var opt = u.searchParams.get("option");
            if (opt && OPTION_TIER_MAP[opt]) return OPTION_TIER_MAP[opt];
            var variant = u.searchParams.get("variant");
            if (variant) return variant.toLowerCase();
        } catch (_eTier) { }
        return "single";
    }

    function isExtensionOrDocsLink(href, linkEl) {
        if (linkEl && linkEl.getAttribute("data-analytics-event") === "extension_click") return true;
        if (!href) return false;
        var lower = String(href).toLowerCase();
        if (lower.indexOf("chromewebstore.google.com") !== -1 || lower.indexOf("chrome.google.com/webstore") !== -1) {
            return true;
        }
        if (/(\/|^)(docs|chrome_extension)(\/|$)|\.(pdf|zxp)(\?|#|$)/i.test(lower)) {
            return true;
        }
        return false;
    }

    function trackDemo(demoName) {
        var name = sanitizeToken(demoName);
        if (!name) return false;
        return track("demo_interact", { demo: name });
    }

    function initScrollDepthTracking() {
        var fired = {};
        var rawSaved = safeStorageGet(global.sessionStorage, SESSION_SCROLL_KEY);
        if (rawSaved) {
            try {
                var arr = JSON.parse(rawSaved);
                if (Array.isArray(arr)) {
                    for (var s = 0; s < arr.length; s++) fired[arr[s]] = true;
                }
            } catch (_eScroll) { }
        }
        var rafPending = false;
        function checkScroll() {
            rafPending = false;
            var docEl = document.documentElement;
            var body = document.body;
            var scrollTop = global.scrollY || (docEl && docEl.scrollTop) || (body && body.scrollTop) || 0;
            var winH = global.innerHeight || (docEl && docEl.clientHeight) || 0;
            var docH = Math.max(
                docEl ? docEl.scrollHeight : 0,
                body ? body.scrollHeight : 0
            );
            var maxScroll = Math.max(1, docH - winH);
            var pct = docH <= winH ? 100 : Math.min(100, Math.round((scrollTop / maxScroll) * 100));
            var newlyFired = false;
            for (var i = 0; i < SCROLL_MILESTONES.length; i++) {
                var m = SCROLL_MILESTONES[i];
                var label = m + "%";
                if (pct >= m && !fired[label]) {
                    fired[label] = true;
                    newlyFired = true;
                    track("scroll_depth", { depth: label });
                }
            }
            if (newlyFired) {
                safeStorageSet(global.sessionStorage, SESSION_SCROLL_KEY, JSON.stringify(Object.keys(fired)));
            }
        }
        function onScroll() {
            if (rafPending) return;
            rafPending = true;
            if (typeof global.requestAnimationFrame === "function") {
                global.requestAnimationFrame(checkScroll);
            } else {
                setTimeout(checkScroll, 50);
            }
        }
        global.addEventListener("scroll", onScroll, { passive: true });
    }

    function initDomTracking() {
        captureTrackingFromLocation();
        syncAllGumroadLinks();

        // Route & history preservation
        global.addEventListener("popstate", syncAllGumroadLinks);
        global.addEventListener("hashchange", syncAllGumroadLinks);
        if (global.history) {
            ["pushState", "replaceState"].forEach(function (methodName) {
                var orig = global.history[methodName];
                if (typeof orig === "function") {
                    global.history[methodName] = function () {
                        var res = orig.apply(this, arguments);
                        syncAllGumroadLinks();
                        return res;
                    };
                }
            });
        }

        // Capture-phase click attribution & custom events (runs before Gumroad overlay opens)
        document.addEventListener("click", function (e) {
            var target = e.target;
            if (!target || typeof target.closest !== "function") return;

            var link = target.closest("a[href]");
            if (link) {
                var rawHref = link.getAttribute("href") || "";
                if (isGumroadProductUrl(rawHref)) {
                    var state = captureTrackingFromLocation();
                    applyTrackingToElement(link, state);
                    track("gumroad_click", {
                        tier: resolveGumroadTier(link, link.href || rawHref),
                        label: cleanLabel(link),
                        destination: link.href || rawHref
                    });
                    return;
                }
                if (isExtensionOrDocsLink(rawHref, link)) {
                    track("extension_click", {
                        label: cleanLabel(link),
                        destination: link.href || rawHref
                    });
                    return;
                }
            }

            // Interactive showcase triggers (chapter tabs, Web Bridge sequence buttons, carousel arrows/links)
            var chapterBtn = target.closest(".da-chapter-btn[data-chapter]");
            if (chapterBtn) {
                trackDemo("chapter:" + (chapterBtn.getAttribute("data-chapter") || "all"));
                return;
            }
            var seqBtn = target.closest(".da-seq-btn[data-seq-src]");
            if (seqBtn) {
                trackDemo("web-bridge:" + (cleanLabel(seqBtn) || seqBtn.getAttribute("data-seq-src")));
                return;
            }
            var carouselNav = target.closest("#daCarouselPrev, #daCarouselNext");
            if (carouselNav) {
                trackDemo(carouselNav.id === "daCarouselPrev" ? "carousel:prev" : "carousel:next");
                return;
            }
            var carouselLink = target.closest("a.da-carousel-link[href^='#']");
            if (carouselLink) {
                trackDemo("carousel:" + (carouselLink.getAttribute("href") || "").slice(1));
                return;
            }
        }, true);

        // User-initiated demo video play tracking (ignore automatic scroll-focus & hero ambient autoplay)
        document.addEventListener("play", function (e) {
            var vid = e.target;
            if (!vid || vid.tagName !== "VIDEO") return;
            if (vid.dataset && vid.dataset.autoPlaying === "1") {
                delete vid.dataset.autoPlaying;
                return;
            }
            if (vid.hasAttribute("autoplay") || (vid.classList && vid.classList.contains("da-hero-gif"))) {
                return;
            }
            var row = typeof vid.closest === "function" ? vid.closest("[id^='demo-']") : null;
            var demoId = row ? row.id : "";
            if (!demoId) {
                var src = vid.currentSrc || vid.getAttribute("src") || "";
                demoId = src.split("/").pop().replace(/\?.*$/, "") || "video";
            }
            trackDemo(demoId);
        }, true);

        if (typeof MutationObserver === "function" && document.body) {
            var observer = new MutationObserver(function (mutations) {
                var state = readStoredAffiliateId() || readStoredOfferCode() || Object.keys(readStoredUtmParams()).length > 0
                    ? captureTrackingFromLocation()
                    : null;
                if (!state) return;
                for (var mi = 0; mi < mutations.length; mi++) {
                    var m = mutations[mi];
                    if (m.type === "attributes") {
                        applyTrackingToElement(m.target, state);
                    } else if (m.addedNodes && m.addedNodes.length) {
                        for (var ni = 0; ni < m.addedNodes.length; ni++) {
                            var node = m.addedNodes[ni];
                            if (node.nodeType !== 1) continue;
                            applyTrackingToElement(node, state);
                            if (typeof node.querySelectorAll === "function") {
                                var inner = node.querySelectorAll('a[href*="gumroad.com"], a[href*="gum.co"], iframe[src*="gumroad.com"], iframe[src*="gum.co"]');
                                for (var ii = 0; ii < inner.length; ii++) {
                                    applyTrackingToElement(inner[ii], state);
                                }
                            }
                        }
                    }
                }
            });
            observer.observe(document.body, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ["href", "src"]
            });
        }

        initScrollDepthTracking();
    }

    global.DarkArtsAnalytics = {
        track: track,
        trackDemo: trackDemo,
        getTrackingState: captureTrackingFromLocation,
        appendTrackingToGumroadUrl: appendTrackingToGumroadUrl,
        syncAllGumroadLinks: syncAllGumroadLinks
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initDomTracking);
    } else {
        initDomTracking();
    }
})(window);
