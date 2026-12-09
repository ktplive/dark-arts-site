(function () {
    "use strict";

    // Gumroad affiliate referral pass-through tracking
    // Adheres to Gumroad Help Article 333, Article 249 (sticky links), and gumroad-bundle.js:
    // - Accepts ?affiliate_id=<id>, ?a=<id> (Gumroad native shorthand), or ?ref=<id> (also extracts <id> if a full /a/<id> URL is passed)
    // - Persists for 30 days in localStorage (matching Gumroad's 30-day direct-affiliate cookie window) with most-recent-click-wins
    // - Mirrors into sessionStorage ("da_affiliate_id") for same-tab inspection/fallback
    // - Appends ?affiliate_id=<id> (plus optional ?offer_code=<code>) only to Gumroad product/checkout links (/l/..., /a/<id>/<permalink>, gum.co)
    var AFFILIATE_SESSION_KEY = "da_affiliate_id";
    var AFFILIATE_LOCAL_KEY = "da_affiliate_referral_v1";
    var OFFER_SESSION_KEY = "da_offer_code";
    var AFFILIATE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days per Gumroad Article 333

    function normalizeAffiliateId(rawVal) {
        if (!rawVal) return "";
        var trimmed = String(rawVal).trim();
        if (!trimmed) return "";
        // If an affiliate pasted their full Gumroad link (e.g. https://gumroad.com/a/12345678 or /a/12345678/lfboiy), extract the ID after /a/
        var pathMatch = trimmed.match(/\/a\/([A-Za-z0-9_-]+)/);
        if (pathMatch && pathMatch[1]) {
            return pathMatch[1];
        }
        // Only allow clean URL-safe identifier characters
        var cleanMatch = trimmed.match(/^[A-Za-z0-9_-]{1,64}$/);
        return cleanMatch ? cleanMatch[0] : "";
    }

    function readStoredAffiliateId() {
        var now = Date.now();
        try {
            if (window.localStorage) {
                var raw = window.localStorage.getItem(AFFILIATE_LOCAL_KEY);
                if (raw) {
                    var parsed = JSON.parse(raw);
                    if (parsed && parsed.id && Number(parsed.expiresAt) > now) {
                        var validId = normalizeAffiliateId(parsed.id);
                        if (validId) return validId;
                    } else {
                        window.localStorage.removeItem(AFFILIATE_LOCAL_KEY);
                    }
                }
            }
        } catch (_eLocalGet) { }
        try {
            var sessVal = (window.sessionStorage && window.sessionStorage.getItem(AFFILIATE_SESSION_KEY)) || "";
            return normalizeAffiliateId(sessVal);
        } catch (_eSessGet) {
            return "";
        }
    }

    function writeStoredAffiliateId(id) {
        var clean = normalizeAffiliateId(id);
        if (!clean) return;
        try {
            if (window.localStorage) {
                window.localStorage.setItem(
                    AFFILIATE_LOCAL_KEY,
                    JSON.stringify({ id: clean, expiresAt: Date.now() + AFFILIATE_TTL_MS })
                );
            }
        } catch (_eLocalSet) { }
        try {
            if (window.sessionStorage) {
                window.sessionStorage.setItem(AFFILIATE_SESSION_KEY, clean);
            }
        } catch (_eSessSet) { }
    }

    function readStoredOfferCode() {
        try {
            return (window.sessionStorage && window.sessionStorage.getItem(OFFER_SESSION_KEY)) || "";
        } catch (_eOfferGet) {
            return "";
        }
    }

    function writeStoredOfferCode(code) {
        var clean = String(code || "").trim();
        if (!clean || !/^[A-Za-z0-9_-]{1,64}$/.test(clean)) return;
        try {
            if (window.sessionStorage) {
                window.sessionStorage.setItem(OFFER_SESSION_KEY, clean);
            }
        } catch (_eOfferSet) { }
    }

    function parseTrackingFromSearch(searchStr) {
        var result = { affiliateId: "", offerCode: "" };
        if (!searchStr || typeof URLSearchParams !== "function") return result;
        try {
            var q = searchStr.charAt(0) === "?" ? searchStr.slice(1) : searchStr;
            var params = new URLSearchParams(q);
            // Match gumroad-bundle.js priority (affiliate_id ?? a) plus ref fallback
            var rawAff = params.get("affiliate_id") || params.get("a") || params.get("ref") || "";
            result.affiliateId = normalizeAffiliateId(rawAff);
            var rawOffer = params.get("offer_code") || "";
            if (/^[A-Za-z0-9_-]{1,64}$/.test(rawOffer.trim())) {
                result.offerCode = rawOffer.trim();
            }
        } catch (_eParams) { }
        return result;
    }

    function captureAffiliateIdFromLocation() {
        var found = parseTrackingFromSearch(window.location.search || "");
        if ((!found.affiliateId || !found.offerCode) && window.location.hash && window.location.hash.indexOf("?") !== -1) {
            var hashFound = parseTrackingFromSearch(window.location.hash.slice(window.location.hash.indexOf("?")));
            if (!found.affiliateId) found.affiliateId = hashFound.affiliateId;
            if (!found.offerCode) found.offerCode = hashFound.offerCode;
        }
        if (found.offerCode) {
            writeStoredOfferCode(found.offerCode);
        }
        // Most-recent-click-wins per Gumroad Article 333 ("Order of Affiliate Sales")
        if (found.affiliateId) {
            writeStoredAffiliateId(found.affiliateId);
            return found.affiliateId;
        }
        var stored = readStoredAffiliateId();
        if (stored) {
            try {
                if (window.sessionStorage && !window.sessionStorage.getItem(AFFILIATE_SESSION_KEY)) {
                    window.sessionStorage.setItem(AFFILIATE_SESSION_KEY, stored);
                }
            } catch (_eMirror) { }
        }
        return stored;
    }

    function isGumroadShortHost(hostname) {
        var host = String(hostname || "").toLowerCase().replace(/\.$/, "");
        return host === "gum.co";
    }

    function isGumroadHostname(hostname) {
        var host = String(hostname || "").toLowerCase().replace(/\.$/, "");
        return host === "gumroad.com" || host.slice(-12) === ".gumroad.com" || isGumroadShortHost(host);
    }

    function appendAffiliateToGumroadUrl(rawUrl, affiliateId) {
        var offerCode = readStoredOfferCode();
        if (!rawUrl || (!affiliateId && !offerCode)) return rawUrl;
        var trimmed = String(rawUrl).trim();
        if (!trimmed || trimmed.charAt(0) === "#") return rawUrl;
        try {
            var parsed = new URL(trimmed, window.location.href);
            if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || !isGumroadHostname(parsed.hostname)) {
                return rawUrl;
            }
            if (!isGumroadShortHost(parsed.hostname)) {
                // Convert /a/<affiliateId>/<permalink> to /l/<permalink> (matching gumroad-bundle.js)
                var affPath = /^\/a\/([^/]+)\/([^/]+)\/?$/.exec(parsed.pathname);
                if (affPath && affPath[1] && affPath[2]) {
                    parsed.pathname = "/l/" + affPath[2];
                    if (!affiliateId) affiliateId = normalizeAffiliateId(affPath[1]);
                }
                // Only rewrite product/checkout permalinks (/l/...), leaving /affiliates signup or /help/... links untouched
                if (parsed.pathname.indexOf("/l/") !== 0) {
                    return rawUrl;
                }
            }
            if (affiliateId) {
                parsed.searchParams.set("affiliate_id", affiliateId);
            }
            if (offerCode && !parsed.searchParams.get("offer_code")) {
                parsed.searchParams.set("offer_code", offerCode);
            }
            return parsed.toString();
        } catch (_eUrl) {
            return rawUrl;
        }
    }

    function applyAffiliateToElement(el, affiliateId) {
        if (!el || typeof el.getAttribute !== "function") return;
        if (typeof el.closest === "function" && el.closest("[data-gumroad-ignore='true']")) return;
        var attr = el.tagName === "IFRAME" ? "src" : "href";
        var cur = el.getAttribute(attr);
        if (!cur) return;
        var lower = cur.toLowerCase();
        if (lower.indexOf("gumroad.com") === -1 && lower.indexOf("gum.co") === -1) return;
        var next = appendAffiliateToGumroadUrl(cur, affiliateId);
        if (next && next !== cur) {
            el.setAttribute(attr, next);
        }
    }

    function syncAllGumroadLinks() {
        var affiliateId = captureAffiliateIdFromLocation();
        if (!affiliateId && !readStoredOfferCode()) return;
        var els = document.querySelectorAll('a[href*="gumroad.com"], a[href*="gum.co"], iframe[src*="gumroad.com"], iframe[src*="gum.co"]');
        for (var i = 0; i < els.length; i++) {
            applyAffiliateToElement(els[i], affiliateId);
        }
    }

    captureAffiliateIdFromLocation();

    // Centralized Launch Promo Config (set enabled: false after Dec 24 to revert pricing)
    var PROMO_CONFIG = {
        enabled: true,
        badgeText: "25% Launch Discount \u00B7 Ends Dec 24",
        noteText: "25% Launch Discount applied automatically at checkout through Dec 24",
        tiers: {
            single: { base: 69, discounted: 51.75 },
            team:   { base: 199, discounted: 149.25 },
            studio: { base: 349, discounted: 261.75 }
        }
    };

    function formatUsd(amount) {
        var rounded = Math.round(Number(amount) * 100) / 100;
        if (Math.round(rounded * 100) % 100 === 0) {
            return "$" + String(Math.round(rounded));
        }
        return "$" + rounded.toFixed(2);
    }

    function setPriceContent(el, baseAmount, discAmount, prefix, suffix) {
        if (!el) return;
        while (el.firstChild) el.removeChild(el.firstChild);
        if (prefix) el.appendChild(document.createTextNode(prefix));
        if (PROMO_CONFIG.enabled) {
            var s = document.createElement("s");
            s.className = "da-price-strike";
            s.textContent = formatUsd(baseAmount);
            el.appendChild(s);
            el.appendChild(document.createTextNode(" " + formatUsd(discAmount)));
        } else {
            el.appendChild(document.createTextNode(formatUsd(baseAmount)));
        }
        if (suffix) el.appendChild(document.createTextNode(suffix));
    }

    function syncStaticPromoElements() {
        var els = document.querySelectorAll("[data-da-price-tier]");
        for (var i = 0; i < els.length; i++) {
            var el = els[i];
            var tierKey = el.getAttribute("data-da-price-tier") || "single";
            var tierInfo = PROMO_CONFIG.tiers[tierKey] || PROMO_CONFIG.tiers.single;
            var prefix = el.getAttribute("data-da-price-prefix") || "";
            var suffix = el.getAttribute("data-da-price-suffix") || "";
            setPriceContent(el, tierInfo.base, tierInfo.discounted, prefix, suffix);
        }
        var seatNoteEl = document.getElementById("daTeamSeatNote");
        if (seatNoteEl) {
            var teamInfo = PROMO_CONFIG.tiers.team;
            var perSeat = (PROMO_CONFIG.enabled ? teamInfo.discounted : teamInfo.base) / 5;
            seatNoteEl.textContent = "~" + formatUsd(perSeat) + " / seat";
        }
        var launchNoteEl = document.getElementById("daLaunchNote");
        if (launchNoteEl) {
            launchNoteEl.textContent = PROMO_CONFIG.noteText;
            launchNoteEl.hidden = !PROMO_CONFIG.enabled;
        }
        var promoPillEl = document.getElementById("daPricingPromoPill");
        if (promoPillEl) {
            promoPillEl.textContent = PROMO_CONFIG.badgeText;
            promoPillEl.hidden = !PROMO_CONFIG.enabled;
        }
    }

    // Hero Gumroad license / qty / pricing summary
    var licenseSelect = document.getElementById("daLicenseSelect");
    var qtyMinus = document.getElementById("daQtyMinus");
    var qtyPlus = document.getElementById("daQtyPlus");
    var qtyInput = document.getElementById("daQtyInput");
    var priceDisplay = document.getElementById("daPriceDisplay");
    var gumroadBtn = document.getElementById("daGumroadBtn");
    var gumroadBtnLabel = document.getElementById("daGumroadBtnLabel");

    function syncGumroadSummary() {
        if (!licenseSelect || !qtyInput || !priceDisplay || !gumroadBtn) return;
        var opt = licenseSelect.options[licenseSelect.selectedIndex];
        var tier = licenseSelect.value || "single";
        var tierInfo = PROMO_CONFIG.tiers[tier];
        var unitBase = tierInfo ? tierInfo.base : (opt ? parseInt(opt.getAttribute("data-price"), 10) : 69);
        if (isNaN(unitBase) || unitBase <= 0) unitBase = 69;
        var unitDisc = tierInfo ? tierInfo.discounted : Math.round(unitBase * 75) / 100;

        var qty = parseInt(qtyInput.value, 10);
        if (isNaN(qty) || qty < 1) qty = 1;
        if (qty > 50) qty = 50;
        qtyInput.value = String(qty);

        var totalBase = unitBase * qty;
        var totalDisc = unitDisc * qty;
        setPriceContent(priceDisplay, totalBase, totalDisc, "", "");
        setPriceContent(gumroadBtnLabel || gumroadBtn, totalBase, totalDisc, "Buy on Gumroad \u2014 ", "");

        var param = (opt && opt.getAttribute("data-gumroad-param")) || ("variant=" + encodeURIComponent(tier));
        var baseHref = "https://mamointeractive.gumroad.com/l/lfboiy?wanted=true&" + param + "&quantity=" + qty;
        gumroadBtn.setAttribute(
            "href",
            appendAffiliateToGumroadUrl(baseHref, captureAffiliateIdFromLocation())
        );
    }

    if (licenseSelect) licenseSelect.addEventListener("change", syncGumroadSummary);
    if (qtyInput) qtyInput.addEventListener("input", syncGumroadSummary);
    if (qtyMinus && qtyInput) {
        qtyMinus.addEventListener("click", function () {
            var v = parseInt(qtyInput.value, 10) || 1;
            qtyInput.value = String(Math.max(1, v - 1));
            syncGumroadSummary();
        });
    }
    if (qtyPlus && qtyInput) {
        qtyPlus.addEventListener("click", function () {
            var v = parseInt(qtyInput.value, 10) || 1;
            qtyInput.value = String(Math.min(50, v + 1));
            syncGumroadSummary();
        });
    }
    syncStaticPromoElements();
    syncGumroadSummary();
    syncAllGumroadLinks();

    // Re-sync on client-side route changes, dynamic DOM additions, or clicks before Gumroad overlay opens
    window.addEventListener("popstate", syncAllGumroadLinks);
    window.addEventListener("hashchange", syncAllGumroadLinks);
    if (window.history) {
        ["pushState", "replaceState"].forEach(function (methodName) {
            var orig = window.history[methodName];
            if (typeof orig === "function") {
                window.history[methodName] = function () {
                    var res = orig.apply(this, arguments);
                    syncAllGumroadLinks();
                    return res;
                };
            }
        });
    }
    document.addEventListener("click", function (e) {
        var link = e.target && typeof e.target.closest === "function"
            ? e.target.closest('a[href*="gumroad.com"], a[href*="gum.co"]')
            : null;
        if (link) {
            applyAffiliateToElement(link, captureAffiliateIdFromLocation());
        }
    }, true);
    if (typeof MutationObserver === "function" && document.body) {
        var gumroadObserver = new MutationObserver(function (mutations) {
            var affiliateId = readStoredAffiliateId();
            if (!affiliateId && !readStoredOfferCode()) return;
            for (var mi = 0; mi < mutations.length; mi++) {
                var m = mutations[mi];
                if (m.type === "attributes") {
                    applyAffiliateToElement(m.target, affiliateId);
                } else if (m.addedNodes && m.addedNodes.length) {
                    for (var ni = 0; ni < m.addedNodes.length; ni++) {
                        var node = m.addedNodes[ni];
                        if (node.nodeType !== 1) continue;
                        applyAffiliateToElement(node, affiliateId);
                        if (typeof node.querySelectorAll === "function") {
                            var inner = node.querySelectorAll('a[href*="gumroad.com"], a[href*="gum.co"], iframe[src*="gumroad.com"], iframe[src*="gum.co"]');
                            for (var ii = 0; ii < inner.length; ii++) {
                                applyAffiliateToElement(inner[ii], affiliateId);
                            }
                        }
                    }
                }
            }
        });
        gumroadObserver.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["href", "src"]
        });
    }

    function revealTargetAndChildren(el) {
        if (!el) return;
        if (el.classList && el.classList.contains("da-reveal")) {
            el.classList.add("is-revealed");
        }
        if (typeof el.closest === "function") {
            var parentRev = el.closest(".da-reveal");
            if (parentRev) parentRev.classList.add("is-revealed");
        }
        if (typeof el.querySelectorAll === "function") {
            var inner = el.querySelectorAll(".da-reveal");
            for (var ii = 0; ii < inner.length; ii++) {
                var r = inner[ii].getBoundingClientRect();
                if (r.top < (window.innerHeight || 900) * 1.15) {
                    inner[ii].classList.add("is-revealed");
                }
            }
        }
    }

    function jumpToDemoSection(id) {
        if (!id) return;
        var targetEl = document.getElementById(id);
        if (!targetEl) return;
        revealTargetAndChildren(targetEl);
        if (targetEl.classList.contains("is-filtered-out") && typeof setActiveChapter === "function") {
            setActiveChapter("all");
        }
        setTimeout(function () {
            targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
            targetEl.classList.remove("is-flash");
            void targetEl.offsetWidth;
            targetEl.classList.add("is-flash");
            setTimeout(function () {
                targetEl.classList.remove("is-flash");
            }, 1600);
        }, 16);
    }

    // Continuous Infinite Momentum Carousel — Images stay still unless centered in view (or hovered)
    var carouselSection = document.getElementById("daFeatureCarouselSection");
    var carouselViewport = document.getElementById("daCarouselViewport");
    var carouselTrack = document.getElementById("daCarouselTrack");
    var carouselPrevBtn = document.getElementById("daCarouselPrev");
    var carouselNextBtn = document.getElementById("daCarouselNext");

    if (carouselViewport && carouselTrack) {
        var origCards = Array.prototype.slice.call(carouselTrack.children);
        for (var ci = 0; ci < origCards.length; ci++) {
            var clone = origCards[ci].cloneNode(true);
            clone.setAttribute("aria-hidden", "true");
            carouselTrack.appendChild(clone);
        }

        var allCarouselCards = Array.prototype.slice.call(carouselTrack.children);
        var activeMediaCard = null;
        var lastCenterCard = null;
        var isCarouselInView = false;
        var snapRemaining = 0;

        // Freeze GIF thumbnails onto crisp static canvas frames when off-center
        function freezeGifImage(mediaBox, gifImg) {
            if (!mediaBox || !gifImg || mediaBox.querySelector("canvas.da-gif-poster")) return;
            var posterCanvas = document.createElement("canvas");
            posterCanvas.className = "da-gif-poster";
            posterCanvas.setAttribute("aria-hidden", "true");
            mediaBox.insertBefore(posterCanvas, gifImg);

            function drawStill() {
                if (!gifImg.naturalWidth || !gifImg.naturalHeight) return;
                posterCanvas.width = gifImg.naturalWidth;
                posterCanvas.height = gifImg.naturalHeight;
                try {
                    var ctx = posterCanvas.getContext("2d");
                    if (ctx) ctx.drawImage(gifImg, 0, 0);
                } catch (_eCanvas) { }
            }

            if (gifImg.complete && gifImg.naturalWidth > 0) {
                drawStill();
            } else {
                gifImg.addEventListener("load", drawStill, { once: true });
            }
        }

        for (var ai = 0; ai < allCarouselCards.length; ai++) {
            (function (card) {
                var mediaEl = card.querySelector(".da-carousel-media");
                var gifEl = mediaEl ? mediaEl.querySelector("img.is-gif") : null;
                if (mediaEl && gifEl) {
                    freezeGifImage(mediaEl, gifEl);
                }
            })(allCarouselCards[ai]);
        }

        var BASE_AUTO_SPEED = 0.20;
        var carouselDir = 1;
        var carouselOffset = 0;
        var carouselVel = 0;
        var isDraggingCarousel = false;
        var isHoveringCarousel = false;
        var dragStartX = 0;
        var dragLastX = 0;
        var dragLastTime = 0;
        var dragDistance = 0;

        function getHalfTrackWidth() {
            var total = carouselTrack.scrollWidth || 0;
            return total > 0 ? (total / 2) : 0;
        }

        function wrapCarouselOffset(val) {
            var half = getHalfTrackWidth();
            if (half <= 0) return 0;
            var out = val % half;
            if (out < 0) out += half;
            return out;
        }

        function resetHarmonyToFirstFrame(card) {
            if (!card) return;
            var hImgs = card.querySelectorAll(".da-harmony-fader img.is-harmony-frame");
            for (var hi = 0; hi < hImgs.length; hi++) {
                hImgs[hi].classList.toggle("is-active", hi === 0);
            }
        }

        function syncCarouselSpotlight() {
            var vpW = carouselViewport.clientWidth || 0;
            var vpCenter = vpW * 0.5;
            var bestCard = null;
            var bestDist = Infinity;

            if (vpW > 0) {
                for (var k = 0; k < allCarouselCards.length; k++) {
                    var c = allCarouselCards[k];
                    var cCenter = (c.offsetLeft + c.offsetWidth * 0.5) - carouselOffset;
                    var dist = Math.abs(cCenter - vpCenter);
                    if (dist < bestDist) {
                        bestDist = dist;
                        bestCard = c;
                    }
                }
            }

            if (bestCard !== lastCenterCard) {
                if (lastCenterCard) lastCenterCard.classList.remove("is-center");
                if (bestCard) bestCard.classList.add("is-center");
                lastCenterCard = bestCard;
            }

            var nextActive = isCarouselInView ? bestCard : null;
            if (nextActive !== activeMediaCard) {
                if (activeMediaCard) {
                    activeMediaCard.classList.remove("is-active-media");
                    resetHarmonyToFirstFrame(activeMediaCard);
                }
                if (nextActive) {
                    nextActive.classList.add("is-active-media");
                }
                activeMediaCard = nextActive;
            }
        }

        if (carouselSection && typeof IntersectionObserver === "function") {
            var carouselObserver = new IntersectionObserver(function (entries) {
                for (var ei = 0; ei < entries.length; ei++) {
                    isCarouselInView = entries[ei].isIntersecting;
                    syncCarouselSpotlight();
                }
            }, { threshold: 0.28 });
            carouselObserver.observe(carouselSection);
        } else {
            isCarouselInView = true;
        }

        carouselViewport.addEventListener("mouseenter", function () {
            isHoveringCarousel = true;
        });
        carouselViewport.addEventListener("mouseleave", function () {
            isHoveringCarousel = false;
        });

        carouselViewport.addEventListener("pointerdown", function (e) {
            if (e.button !== 0) return;
            if (e.target && typeof e.target.closest === "function" && e.target.closest("a, button")) {
                return;
            }
            snapRemaining = 0;
            isDraggingCarousel = true;
            dragStartX = e.clientX;
            dragLastX = e.clientX;
            dragDistance = 0;
            dragLastTime = performance.now();
            carouselVel = 0;
            carouselViewport.classList.add("is-dragging");
            if (typeof carouselViewport.setPointerCapture === "function") {
                try { carouselViewport.setPointerCapture(e.pointerId); } catch (_eCap) { }
            }
        });

        carouselViewport.addEventListener("pointermove", function (e) {
            if (!isDraggingCarousel) return;
            var now = performance.now();
            var dx = e.clientX - dragLastX;
            dragDistance += Math.abs(dx);
            var dt = Math.max(8, now - dragLastTime);
            carouselOffset = wrapCarouselOffset(carouselOffset - dx);
            carouselTrack.style.transform = "translate3d(" + (-carouselOffset).toFixed(2) + "px, 0, 0)";
            syncCarouselSpotlight();
            carouselVel = Math.max(-28, Math.min(28, (-dx / dt) * 16.6));
            if (Math.abs(carouselVel) > 0.15) {
                carouselDir = carouselVel < 0 ? -1 : 1;
            }
            dragLastX = e.clientX;
            dragLastTime = now;
        });

        function endCarouselDrag(e) {
            if (!isDraggingCarousel) return;
            isDraggingCarousel = false;
            carouselViewport.classList.remove("is-dragging");
            if (e && typeof carouselViewport.releasePointerCapture === "function") {
                try { carouselViewport.releasePointerCapture(e.pointerId); } catch (_eRel) { }
            }
            if (Math.abs(carouselVel) < 0.35) {
                carouselVel = carouselDir * BASE_AUTO_SPEED;
            }
            void dragStartX;
        }

        carouselViewport.addEventListener("pointerup", endCarouselDrag);
        carouselViewport.addEventListener("pointercancel", endCarouselDrag);

        carouselTrack.addEventListener("click", function (e) {
            if (dragDistance > 8) {
                var draggedLink = e.target && typeof e.target.closest === "function" ? e.target.closest("a.da-carousel-link") : null;
                if (draggedLink) e.preventDefault();
                dragDistance = 0;
                return;
            }
            var link = e.target && typeof e.target.closest === "function" ? e.target.closest("a.da-carousel-link") : null;
            if (link) {
                var href = link.getAttribute("href") || "";
                if (href.charAt(0) === "#") {
                    e.preventDefault();
                    jumpToDemoSection(href.slice(1));
                }
                return;
            }
            var clickedCard = e.target && typeof e.target.closest === "function" ? e.target.closest(".da-carousel-card") : null;
            if (clickedCard && clickedCard !== lastCenterCard) {
                var vpW = carouselViewport.clientWidth || 0;
                var half = getHalfTrackWidth();
                if (vpW > 0 && half > 0) {
                    var targetOff = wrapCarouselOffset((clickedCard.offsetLeft + clickedCard.offsetWidth * 0.5) - (vpW * 0.5));
                    var diff = targetOff - carouselOffset;
                    if (diff > half * 0.5) diff -= half;
                    if (diff < -half * 0.5) diff += half;
                    snapRemaining = diff;
                }
            }
        });

        if (carouselPrevBtn) {
            carouselPrevBtn.addEventListener("click", function () {
                snapRemaining = 0;
                carouselDir = -1;
                carouselVel = -12;
            });
        }
        if (carouselNextBtn) {
            carouselNextBtn.addEventListener("click", function () {
                snapRemaining = 0;
                carouselDir = 1;
                carouselVel = 12;
            });
        }

        var lastTickTs = performance.now();
        function tickCarousel(nowTs) {
            var now = typeof nowTs === "number" ? nowTs : performance.now();
            var dt = Math.min(0.05, Math.max(0.004, (now - lastTickTs) / 1000));
            lastTickTs = now;
            if (!isDraggingCarousel) {
                if (Math.abs(snapRemaining) > 0.01) {
                    var step = snapRemaining * Math.min(1, dt * 10);
                    if (Math.abs(snapRemaining) < 0.8) {
                        carouselOffset = wrapCarouselOffset(carouselOffset + snapRemaining);
                        snapRemaining = 0;
                        carouselVel = 0;
                    } else {
                        carouselOffset = wrapCarouselOffset(carouselOffset + step);
                        snapRemaining -= step;
                    }
                    carouselTrack.style.transform = "translate3d(" + (-carouselOffset).toFixed(2) + "px, 0, 0)";
                    syncCarouselSpotlight();
                } else if (!isCarouselInView) {
                    carouselVel = 0;
                } else {
                    var targetSpeed = isHoveringCarousel ? 0 : (carouselDir * BASE_AUTO_SPEED);
                    var rate = isHoveringCarousel ? 7.0 : 3.2;
                    var alpha = 1 - Math.exp(-rate * dt);
                    carouselVel = carouselVel + (targetSpeed - carouselVel) * alpha;
                    if (isHoveringCarousel && Math.abs(carouselVel) < 0.005) {
                        carouselVel = 0;
                    }
                    if (carouselVel !== 0) {
                        carouselOffset = wrapCarouselOffset(carouselOffset + carouselVel * (dt * 60));
                        carouselTrack.style.transform = "translate3d(" + (-carouselOffset).toFixed(2) + "px, 0, 0)";
                        syncCarouselSpotlight();
                    }
                }
            }
            requestAnimationFrame(tickCarousel);
        }
        window.addEventListener("resize", syncCarouselSpotlight);
        syncCarouselSpotlight();
        requestAnimationFrame(tickCarousel);

        var harmonyFaders = carouselTrack.querySelectorAll(".da-harmony-fader");
        if (harmonyFaders.length > 0) {
            var harmonyFrameIdx = 0;
            setInterval(function () {
                if (!isCarouselInView || !activeMediaCard) return;
                var activeFader = activeMediaCard.querySelector(".da-harmony-fader");
                if (!activeFader) return;
                var imgs = activeFader.querySelectorAll("img.is-harmony-frame");
                if (!imgs.length) return;
                harmonyFrameIdx++;
                var activeI = harmonyFrameIdx % imgs.length;
                for (var ii = 0; ii < imgs.length; ii++) {
                    imgs[ii].classList.toggle("is-active", ii === activeI);
                }
            }, 2000);
        }
    }

    // Sequential Dual-Video Player for Web Bridge (Part 1 Fast Capture -> Part 2 Walkthrough)
    var webBridgePlayer = document.getElementById("daWebBridgePlayer");
    var seqBtns = document.querySelectorAll(".da-seq-btn[data-seq-src]");
    var seqStatusEl = document.getElementById("daWebBridgeSeqStatus");
    if (webBridgePlayer && seqBtns.length > 0) {
        var seqIdx = 0;
        function setSeqIndex(nextIdx, autoPlay) {
            seqIdx = ((nextIdx % seqBtns.length) + seqBtns.length) % seqBtns.length;
            var btn = seqBtns[seqIdx];
            var src = btn.getAttribute("data-seq-src");
            var statusTxt = btn.getAttribute("data-seq-status") || "";
            for (var i = 0; i < seqBtns.length; i++) {
                seqBtns[i].classList.toggle("is-active", i === seqIdx);
                seqBtns[i].setAttribute("aria-pressed", i === seqIdx ? "true" : "false");
            }
            if (seqStatusEl && statusTxt) seqStatusEl.textContent = statusTxt;
            if (src && webBridgePlayer.getAttribute("src") !== src) {
                webBridgePlayer.setAttribute("src", src);
                try { webBridgePlayer.load(); } catch (_eL) { }
            }
            webBridgePlayer.muted = true;
            if (autoPlay) {
                try {
                    var p = webBridgePlayer.play();
                    if (p && typeof p.catch === "function") p.catch(function () { });
                } catch (_eP) { }
            }
        }

        for (var bi = 0; bi < seqBtns.length; bi++) {
            (function (idx) {
                seqBtns[idx].addEventListener("click", function () {
                    setSeqIndex(idx, true);
                });
            })(bi);
        }

        webBridgePlayer.addEventListener("ended", function () {
            var wbRow = document.getElementById("demo-web-bridge");
            if (wbRow && !wbRow.classList.contains("is-focused-row")) return;
            setSeqIndex(seqIdx + 1, true);
        });
    }

    // Chapter Filter Bar + Single-Row Focus Controller for Video Walkthroughs
    var chapterBtns = document.querySelectorAll(".da-chapter-btn[data-chapter]");
    var showcaseRows = document.querySelectorAll("#daShowcaseSection .da-showcase-row");
    var showcaseVideos = document.querySelectorAll(".da-showcase-video");

    for (var vi = 0; vi < showcaseVideos.length; vi++) {
        (function (vid) {
            vid.muted = true;
            vid.autoplay = false;
            vid.addEventListener("pause", function () {
                if (vid.dataset.autoPaused === "1") {
                    delete vid.dataset.autoPaused;
                    return;
                }
                var r = vid.getBoundingClientRect();
                if (r.bottom > 0 && r.top < window.innerHeight) {
                    vid.dataset.userPaused = "1";
                }
            });
            vid.addEventListener("play", function () {
                delete vid.dataset.autoPaused;
                delete vid.dataset.userPaused;
            });
        })(showcaseVideos[vi]);
    }

    var focusRafScheduled = false;
    function syncFocusedShowcaseRow() {
        focusRafScheduled = false;
        if (!showcaseRows.length) return;
        var vh = window.innerHeight || 800;
        var targetY = vh * 0.48;
        var bestRow = null;
        var bestDist = Infinity;

        for (var i = 0; i < showcaseRows.length; i++) {
            var row = showcaseRows[i];
            if (row.classList.contains("is-filtered-out")) continue;
            var r = row.getBoundingClientRect();
            if (r.bottom < 80 || r.top > vh - 80) continue;
            var mid = (r.top + r.bottom) * 0.5;
            var dist = Math.abs(mid - targetY);
            if (dist < bestDist) {
                bestDist = dist;
                bestRow = row;
            }
        }

        for (var j = 0; j < showcaseRows.length; j++) {
            var cur = showcaseRows[j];
            var vid = cur.querySelector(".da-showcase-video");
            var isBest = (cur === bestRow);
            cur.classList.toggle("is-focused-row", isBest);
            if (!vid) continue;
            vid.muted = true;
            if (isBest) {
                if (vid.paused && !vid.dataset.userPaused) {
                    try {
                        var vp = vid.play();
                        if (vp && typeof vp.catch === "function") vp.catch(function () { });
                    } catch (_eVp) { }
                }
            } else if (!vid.paused) {
                vid.dataset.autoPaused = "1";
                try { vid.pause(); } catch (_ePause) { }
            }
        }
    }

    function requestShowcaseFocusSync() {
        if (focusRafScheduled) return;
        focusRafScheduled = true;
        requestAnimationFrame(syncFocusedShowcaseRow);
    }

    window.addEventListener("scroll", requestShowcaseFocusSync, { passive: true });
    window.addEventListener("resize", requestShowcaseFocusSync);
    syncFocusedShowcaseRow();

    // Progressive Scroll-Driven Fade-In for Below-the-Fold Sections & Rows
    var revealEls = document.querySelectorAll(".da-reveal");
    var revealRafScheduled = false;

    function syncProgressiveReveal() {
        revealRafScheduled = false;
        if (!revealEls.length) return;
        var vh = window.innerHeight || 900;
        var docH = Math.max(document.documentElement.scrollHeight || 0, document.body ? document.body.scrollHeight : 0);
        var atBottom = (window.scrollY + vh >= docH - 28);
        var startY = vh * 0.94;
        var endY = vh * 0.56;
        var span = Math.max(40, startY - endY);

        var rects = [];
        for (var i = 0; i < revealEls.length; i++) {
            var el = revealEls[i];
            if (el.classList.contains("is-filtered-out")) {
                rects.push(null);
            } else {
                rects.push(el.getBoundingClientRect());
            }
        }

        for (var j = 0; j < revealEls.length; j++) {
            var target = revealEls[j];
            var r = rects[j];
            if (!r || r.height <= 0) continue;
            var probeY = r.top + Math.min(72, r.height * 0.16);
            var raw;
            if (target.classList.contains("is-revealed") || (atBottom && r.top < vh) || probeY <= endY) {
                raw = 1;
            } else if (probeY >= startY) {
                raw = 0;
            } else {
                raw = (startY - probeY) / span;
            }
            var eased = raw >= 1 ? 1 : (raw <= 0 ? 0 : (raw * raw * (3 - 2 * raw)));
            var str = eased.toFixed(3);
            if (target.dataset.scrollP !== str) {
                target.dataset.scrollP = str;
                target.style.setProperty("--da-scroll-p", str);
            }
        }
    }

    function requestProgressiveRevealSync() {
        if (revealRafScheduled) return;
        revealRafScheduled = true;
        requestAnimationFrame(syncProgressiveReveal);
    }

    if (revealEls.length > 0) {
        window.addEventListener("scroll", requestProgressiveRevealSync, { passive: true });
        window.addEventListener("resize", requestProgressiveRevealSync);
        window.addEventListener("load", requestProgressiveRevealSync);
        syncProgressiveReveal();
    }

    function setActiveChapter(chapter) {
        var ch = chapter || "all";
        for (var i = 0; i < chapterBtns.length; i++) {
            var isAct = (chapterBtns[i].getAttribute("data-chapter") === ch);
            chapterBtns[i].classList.toggle("is-active", isAct);
            chapterBtns[i].setAttribute("aria-pressed", isAct ? "true" : "false");
        }
        for (var r = 0; r < showcaseRows.length; r++) {
            var row = showcaseRows[r];
            var rowCat = row.getAttribute("data-chapter") || "";
            var showRow = (ch === "all" || rowCat === ch);
            row.classList.toggle("is-filtered-out", !showRow);
        }
        requestProgressiveRevealSync();
        requestShowcaseFocusSync();
    }
    if (chapterBtns.length > 0 && showcaseRows.length > 0) {
        for (var cbi = 0; cbi < chapterBtns.length; cbi++) {
            (function (btn) {
                btn.addEventListener("click", function () {
                    setActiveChapter(btn.getAttribute("data-chapter") || "all");
                });
            })(chapterBtns[cbi]);
        }
    }

    // Subtle scrolled state for sticky topbar + reveal any jumped anchor target immediately
    var topbarEl = document.getElementById("daTopbar");
    if (topbarEl) {
        function syncTopbarScroll() {
            topbarEl.classList.toggle("is-scrolled", window.scrollY > 18);
        }
        window.addEventListener("scroll", syncTopbarScroll, { passive: true });
        syncTopbarScroll();
    }

    var anchorLinks = document.querySelectorAll("a[href^='#']");
    for (var ali = 0; ali < anchorLinks.length; ali++) {
        anchorLinks[ali].addEventListener("click", function () {
            var href = this.getAttribute("href") || "";
            if (href.length > 1) {
                revealTargetAndChildren(document.getElementById(href.slice(1)));
            }
        });
    }
})();
