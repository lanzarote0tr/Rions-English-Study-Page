(function () {
    const core = window.EnglishStudy;
    // One localStorage entry per text, so tabs on different texts never overwrite each other.
    const studyProgressStoragePrefix = "englishStudyProgress:";
    // Panel/fullscreen state carried from one text to the next (prev/next navigation).
    const studyViewStorageKey = "englishStudyCarriedView";
    const localTextPrefix = core.local.prefix;
    const studyPageContextKeys = {
        previousPage: "englishStudyPreviousPage",
        previousStudyTextPath: "englishStudyPreviousStudyTextPath",
    };
    const loadSettings = core.settings.load;
    const saveSettings = core.settings.save;
    const normalizeStudyMode = core.text.normalizeStudyMode;
    const applyTheme = core.theme.apply;
    const escapeHtml = core.html.escape;
    const parseLocalTextContent = core.local.parseTextContent;

    function loadTextProgress(textPath, signature) {
        try {
            const saved = JSON.parse(localStorage.getItem(`${studyProgressStoragePrefix}${textPath}`) || "{}");
            return saved && saved.signature === signature ? saved : {};
        } catch (error) {
            return {};
        }
    }

    function saveTextProgressEntry(textPath, progress) {
        try {
            localStorage.setItem(`${studyProgressStoragePrefix}${textPath}`, JSON.stringify(progress));
        } catch (error) {
            // Full or blocked storage only costs the resume point, not the current session.
        }
    }

    // Curly quotes and dashes in answers cannot be typed on a normal keyboard.
    function normalizeAnswer(value) {
        return value.trim().toLowerCase()
            .replace(/[‘’]/g, "'")
            .replace(/[“”]/g, '"')
            .replace(/[–—]/g, "-");
    }

    // Every modifier shortcut uses Alt: Shift+letter must stay free for typing capitals.
    function isAltShortcut(event) {
        return event.altKey && !event.shiftKey && !event.ctrlKey && !event.metaKey;
    }

    function scrollBehavior() {
        return core.motion.reduced() ? "auto" : "smooth";
    }

    function loadPreviousStudyContext() {
        try {
            return {
                page: sessionStorage.getItem(studyPageContextKeys.previousPage) || "",
                textPath: sessionStorage.getItem(studyPageContextKeys.previousStudyTextPath) || "",
            };
        } catch (error) {
            return { page: "", textPath: "" };
        }
    }

    function loadCarriedStudyView() {
        try {
            const saved = JSON.parse(sessionStorage.getItem(studyViewStorageKey) || "{}") || {};
            return {
                koreanVisible: Boolean(saved.koreanVisible),
                fullscreen: Boolean(saved.fullscreen),
            };
        } catch (error) {
            return { koreanVisible: false, fullscreen: false };
        }
    }

    function saveCarriedStudyView(view) {
        try {
            sessionStorage.setItem(studyViewStorageKey, JSON.stringify(view));
        } catch (error) {
            // Losing the carried view only resets the panels on the next text.
        }
    }

    function isAlphaNum(char) {
        if (!char) {
            return false;
        }
        try {
            return /[\p{L}\p{N}]/u.test(char);
        } catch (error) {
            return /[A-Za-z0-9]/.test(char);
        }
    }

    function splitIntoSentences(text) {
        const boundaries = [];
        const quoteStack = [];
        const quotePairs = { '"': '"', "'": "'", "“": "”", "‘": "’" };
        const openQuotes = Object.keys(quotePairs);
        const punctRe = /[.!:?\u3002\uFF1F\uFF01]/;
        let start = 0;

        for (let index = 0; index < text.length; index += 1) {
            const char = text[index];
            const lastQuote = quoteStack.length ? quoteStack[quoteStack.length - 1] : null;

            if (quotePairs[char] === char) {
                if (lastQuote === char) {
                    quoteStack.pop();
                } else if (char === "'" && isAlphaNum(text[index - 1]) && isAlphaNum(text[index + 1])) {
                    continue;
                } else {
                    quoteStack.push(char);
                }
            } else if (openQuotes.includes(char)) {
                quoteStack.push(char);
            } else if (lastQuote && quotePairs[lastQuote] === char) {
                quoteStack.pop();
            } else if (punctRe.test(char) && quoteStack.length === 0) {
                let end = index + 1;
                while (end < text.length && (punctRe.test(text[end]) || /\s/.test(text[end]))) {
                    end += 1;
                }
                boundaries.push({ start, end });
                start = end;
                index = end - 1;
            }
        }

        if (start < text.length) {
            boundaries.push({ start, end: text.length });
        }

        return {
            boundaries,
            sentences: boundaries.map((boundary) => text.slice(boundary.start, boundary.end).trim()).filter(Boolean),
        };
    }

    function getEnglishLineBoundaries(linePairs, englishText) {
        if (!Array.isArray(linePairs) || !linePairs.length) {
            return splitIntoSentences(englishText).boundaries;
        }

        const boundaries = [];
        let cursor = 0;
        linePairs.forEach((pair) => {
            const englishLine = (pair.english || "").replace(/\*\*/g, "");
            const end = cursor + englishLine.length;
            boundaries.push({ start: cursor, end });
            cursor = end;
            if (englishText[cursor] === "\n") {
                cursor += 1;
            }
        });
        return boundaries;
    }

    function getTranslationLines(linePairs, koreanText) {
        if (Array.isArray(linePairs) && linePairs.length) {
            return linePairs.map((pair) => pair.korean || "");
        }
        return splitIntoSentences(koreanText).sentences;
    }

    function appendLineBreaks(parent, lineBreaks, offset) {
        lineBreaks.forEach((lineBreak) => {
            if (lineBreak === offset) {
                parent.appendChild(document.createElement("br"));
            }
        });
    }

    // Appends plain text that starts at startOffset of the English text, with a <br> at each line break inside it.
    function appendTextWithLineBreaks(parent, value, startOffset, lineBreaks) {
        let sliceStart = 0;
        lineBreaks.forEach((lineBreak) => {
            const relative = lineBreak - startOffset;
            if (relative < 0 || relative >= value.length) {
                return;
            }
            if (relative > sliceStart) {
                parent.appendChild(document.createTextNode(value.slice(sliceStart, relative)));
            }
            parent.appendChild(document.createElement("br"));
            sliceStart = relative;
        });
        if (sliceStart < value.length) {
            parent.appendChild(document.createTextNode(value.slice(sliceStart)));
        }
    }

    function resolveLocalTextPayload(text) {
        if (!text.text_path || !text.text_path.startsWith(localTextPrefix)) {
            return text;
        }

        const localPath = text.text_path.slice(localTextPrefix.length);
        const localText = window.EnglishStudyLocal && window.EnglishStudyLocal.getText
            ? window.EnglishStudyLocal.getText(localPath)
            : null;
        if (!localText) {
            return {
                ...text,
                title: "개인 텍스트 없음",
                english_content: "이 브라우저에서 저장된 개인 텍스트를 찾을 수 없습니다.",
                korean_content: "",
                line_pairs: [],
                parent_dir_path: localPath.split("/").slice(0, -1).join("/"),
            };
        }

        const parsed = parseLocalTextContent(localText.content);
        return {
            ...text,
            title: localText.name,
            text_path: `${localTextPrefix}${localText.path}`,
            english_content: parsed.english_content,
            korean_content: parsed.korean_content,
            line_pairs: parsed.line_pairs,
            line_breaks: parsed.line_breaks,
            parent_dir_path: localText.parent_path || "",
        };
    }

    function findSentenceIndex(boundaries, cursorIndex) {
        const found = boundaries.findIndex((boundary) => cursorIndex < boundary.end);
        if (found >= 0) {
            return found;
        }
        return boundaries.length ? boundaries.length - 1 : -1;
    }

    function visitHref(href) {
        if (!href) {
            return;
        }
        if (window.EnglishStudyNavigation && typeof window.EnglishStudyNavigation.visit === "function") {
            window.EnglishStudyNavigation.visit(href);
            return;
        }
        window.location.href = href;
    }

    window.EnglishStudyPages = window.EnglishStudyPages || {};
    window.EnglishStudyPages.study = {
        init() {
            if (document.body.dataset.page !== "study") {
                return () => {};
            }

            const studyDataEl = document.getElementById("study-data");
            if (!studyDataEl) {
                return () => {};
            }

            const studyData = JSON.parse(studyDataEl.textContent);
            const resolvedText = resolveLocalTextPayload(studyData.text);
            const progressSignature = core.text.signature(resolvedText.english_content || "");
            const state = {
                text: resolvedText,
                mode: normalizeStudyMode(studyData.mode),
                settings: loadSettings(),
                koreanVisible: false,
                progress: loadTextProgress(resolvedText.text_path, progressSignature),
            };
            const previousContext = loadPreviousStudyContext();
            const arrivedFromOtherText = previousContext.page === "study"
                && previousContext.textPath !== state.text.text_path;
            const carriedView = arrivedFromOtherText ? loadCarriedStudyView() : null;
            if (carriedView) {
                state.koreanVisible = carriedView.koreanVisible;
            }

            let cleanup = () => {};
            let persistCurrentMode = () => {};
            let handleModeThemeChange = () => {};
            let completionNoticeTimer = null;
            let completionConfetti = null;
            const completionDismissEvents = ["keydown", "click"];
            const completionMessages = {
                practice: "글쓰기 완료!",
                fill: "단어 채우기 완료!",
                line: "한줄해석 완료!",
            };

            const studyTitle = document.querySelector(".study-title");
            if (studyTitle) {
                studyTitle.textContent = state.text.title;
            }
            const siteName = document.querySelector('meta[name="application-name"]').content;
            document.title = `${state.text.title} · ${siteName}`;

            function getTextProgress() {
                return state.progress;
            }

            function writeTextProgress(nextProgress) {
                state.progress = { ...nextProgress, signature: progressSignature };
                saveTextProgressEntry(state.text.text_path, state.progress);
            }

            function saveTextProgress(mode, payload) {
                writeTextProgress({ ...state.progress, [mode]: payload });
            }

            function markCompletionNoticeShown(mode) {
                const completionNotices = { ...(state.progress.completionNotices || {}) };
                if (completionNotices[mode]) {
                    return false;
                }
                completionNotices[mode] = true;
                writeTextProgress({ ...state.progress, completionNotices });
                return true;
            }

            function clearCompletionNotice(mode) {
                if (!state.progress.completionNotices || !state.progress.completionNotices[mode]) {
                    return;
                }
                const completionNotices = { ...state.progress.completionNotices };
                delete completionNotices[mode];
                writeTextProgress({ ...state.progress, completionNotices });
            }

            function hideCompletionPopup() {
                const notice = document.getElementById("completionNotice");
                if (notice) {
                    notice.classList.remove("visible");
                    notice.inert = true;
                    notice.setAttribute("aria-hidden", "true");
                }
                if (completionNoticeTimer !== null) {
                    window.clearTimeout(completionNoticeTimer);
                    completionNoticeTimer = null;
                }
                completionDismissEvents.forEach((type) => {
                    document.removeEventListener(type, handleCompletionDismiss, true);
                });
                if (completionConfetti) {
                    completionConfetti.fadeOut();
                }
            }

            function handleCompletionDismiss(event) {
                const notice = document.getElementById("completionNotice");
                if (!notice || !notice.classList.contains("visible")) {
                    return;
                }
                // Dismissing the notice must not also type or activate a control behind it.
                event.preventDefault();
                event.stopImmediatePropagation();
                hideCompletionPopup();
            }

            function getCompletionConfetti() {
                if (completionConfetti) {
                    return completionConfetti;
                }

                const canvas = document.createElement("canvas");
                const context = canvas.getContext("2d");
                const particles = [];
                const colors = ["#ff5f8f", "#ffb54b", "#ffe77b", "#70e2c7", "#7bb9ff", "#b68cff", "#ffffff"];
                let dpr = Math.min(window.devicePixelRatio || 1, 2);
                let width = 0;
                let height = 0;
                let last = performance.now();
                let frameId = null;

                canvas.className = "completion-confetti-canvas";
                canvas.setAttribute("aria-hidden", "true");
                document.body.appendChild(canvas);

                function resize() {
                    dpr = Math.min(window.devicePixelRatio || 1, 2);
                    width = window.innerWidth;
                    height = window.innerHeight;
                    canvas.width = Math.round(width * dpr);
                    canvas.height = Math.round(height * dpr);
                    canvas.style.width = `${width}px`;
                    canvas.style.height = `${height}px`;
                    context.setTransform(dpr, 0, 0, dpr, 0, 0);
                }

                class Paper {
                    constructor(x, y, options = {}) {
                        const angle = options.angle ?? (Math.random() * Math.PI * 2);
                        const speed = options.speed ?? (3.8 + Math.random() * 7.2);
                        this.x = x;
                        this.y = y;
                        this.vx = Math.cos(angle) * speed + (Math.random() - 0.5) * 1.7;
                        this.vy = Math.sin(angle) * speed - (1.3 + Math.random() * 1.4);
                        this.w = 5 + Math.random() * 7;
                        this.h = 8 + Math.random() * 11;
                        this.rotation = Math.random() * Math.PI;
                        this.spin = (Math.random() - 0.5) * 0.55;
                        this.wobble = Math.random() * Math.PI * 2;
                        this.wobbleSpeed = 0.08 + Math.random() * 0.15;
                        this.color = colors[(Math.random() * colors.length) | 0];
                        this.life = 0;
                        this.maxLife = 165 + Math.random() * 105;
                        this.alpha = 1;
                    }

                    update(dt) {
                        const time = dt / 16.67;
                        this.life += time;
                        this.wobble += this.wobbleSpeed * time;
                        this.vx += Math.sin(this.wobble) * 0.026 * time;
                        this.vx *= Math.pow(0.992, time);
                        this.vy += 0.165 * time;
                        this.vy *= Math.pow(0.998, time);
                        this.x += this.vx * time;
                        this.y += this.vy * time;
                        this.rotation += this.spin * time;

                        if (this.y + this.h > height - 2) {
                            this.y = height - 2 - this.h;
                            this.vy *= -0.38;
                            this.vx *= 0.72;
                            this.spin *= 0.82;
                        }
                        if (this.x < -40 || this.x > width + 40 || this.life > this.maxLife) {
                            return false;
                        }
                        this.alpha = Math.max(0, 1 - Math.max(0, this.life - this.maxLife * 0.72) / (this.maxLife * 0.28));
                        return true;
                    }

                    draw() {
                        context.save();
                        context.translate(this.x, this.y);
                        context.rotate(this.rotation + Math.sin(this.wobble) * 0.38);
                        context.globalAlpha = this.alpha;
                        context.fillStyle = this.color;
                        context.fillRect(-this.w / 2, -this.h / 2, this.w, this.h);
                        context.globalAlpha = this.alpha * 0.28;
                        context.fillStyle = "#ffffff";
                        context.fillRect(-this.w / 2, -this.h / 2, this.w, Math.max(1.2, this.h * 0.16));
                        context.restore();
                    }
                }

                function emitAround(element, amount = 190) {
                    if (!element) {
                        return;
                    }

                    const rect = element.getBoundingClientRect();
                    const centerX = rect.left + rect.width / 2;
                    const centerY = rect.top + rect.height / 2;
                    const perimeter = 2 * (rect.width + rect.height);

                    for (let index = 0; index < amount; index += 1) {
                        const edge = Math.random() * perimeter;
                        let x;
                        let y;
                        let normalX;
                        let normalY;

                        if (edge < rect.width) {
                            x = rect.left + edge;
                            y = rect.top;
                            normalX = 0;
                            normalY = -1;
                        } else if (edge < rect.width + rect.height) {
                            x = rect.right;
                            y = rect.top + (edge - rect.width);
                            normalX = 1;
                            normalY = 0;
                        } else if (edge < 2 * rect.width + rect.height) {
                            x = rect.right - (edge - rect.width - rect.height);
                            y = rect.bottom;
                            normalX = 0;
                            normalY = 1;
                        } else {
                            x = rect.left;
                            y = rect.bottom - (edge - 2 * rect.width - rect.height);
                            normalX = -1;
                            normalY = 0;
                        }

                        const dx = x - centerX;
                        const dy = y - centerY;
                        const length = Math.hypot(dx, dy) || 1;
                        const outwardX = dx / length;
                        const outwardY = dy / length;
                        const direction = Math.atan2(outwardY * 0.65 + normalY * 0.8, outwardX * 0.65 + normalX * 0.8);
                        particles.push(new Paper(x + normalX * 6, y + normalY * 6, {
                            angle: direction + (Math.random() - 0.5) * 1.3,
                            speed: 4.2 + Math.random() * 7.3,
                        }));
                    }

                    const centerAmount = Math.floor(amount * 0.18);
                    for (let index = 0; index < centerAmount; index += 1) {
                        particles.push(new Paper(centerX, centerY, {
                            angle: (Math.PI * 2 * index) / centerAmount + (Math.random() - 0.5) * 0.22,
                            speed: 2.8 + Math.random() * 5.2,
                        }));
                    }
                }

                function frame(now) {
                    const dt = Math.min(34, now - last);
                    last = now;
                    context.clearRect(0, 0, width, height);

                    for (let index = particles.length - 1; index >= 0; index -= 1) {
                        if (!particles[index].update(dt)) {
                            particles.splice(index, 1);
                        } else {
                            particles[index].draw();
                        }
                    }

                    frameId = particles.length ? requestAnimationFrame(frame) : null;
                }

                function burst(element, amount = 190) {
                    emitAround(element, amount);
                    if (!frameId && particles.length) {
                        last = performance.now();
                        frameId = requestAnimationFrame(frame);
                    }
                }

                function destroy() {
                    if (frameId) {
                        cancelAnimationFrame(frameId);
                    }
                    window.removeEventListener("resize", resize);
                    canvas.remove();
                    particles.length = 0;
                    if (completionConfetti === instance) {
                        completionConfetti = null;
                    }
                }

                // Let the paper fade instead of vanishing; a new popup gets a fresh canvas meanwhile.
                function fadeOut() {
                    if (completionConfetti === instance) {
                        completionConfetti = null;
                    }
                    const duration = core.motion.duration("--motion-ui");
                    if (!duration) {
                        destroy();
                        return;
                    }
                    canvas.classList.add("fading");
                    window.setTimeout(destroy, duration);
                }

                window.addEventListener("resize", resize, { passive: true });
                resize();
                const instance = { burst, destroy, fadeOut };
                completionConfetti = instance;
                return instance;
            }

            function showCompletionPopup(message) {
                const pageRoot = document.getElementById("page-root");
                if (!pageRoot) {
                    return;
                }
                hideCompletionPopup();

                let notice = document.getElementById("completionNotice");
                if (!notice) {
                    notice = document.createElement("div");
                    notice.id = "completionNotice";
                    notice.className = "completion-notice";
                    notice.setAttribute("role", "status");
                    notice.setAttribute("aria-live", "polite");
                    pageRoot.appendChild(notice);
                }

                notice.innerHTML = "";
                const image = document.createElement("img");
                image.className = "completion-notice-image";
                image.src = "/static/img/clear.gif";
                image.alt = "";
                image.setAttribute("aria-hidden", "true");

                const text = document.createElement("span");
                text.className = "completion-notice-text";
                text.textContent = message;

                const closeButton = document.createElement("button");
                closeButton.type = "button";
                closeButton.className = "completion-notice-close";
                closeButton.textContent = "닫기";
                closeButton.addEventListener("click", hideCompletionPopup, { once: true });

                notice.append(image, text, closeButton);
                notice.inert = false;
                notice.removeAttribute("aria-hidden");
                notice.classList.remove("visible");
                void notice.offsetHeight;
                notice.classList.add("visible");
                completionDismissEvents.forEach((type) => {
                    document.addEventListener(type, handleCompletionDismiss, true);
                });
                requestAnimationFrame(() => {
                    if (notice.isConnected && notice.classList.contains("visible") && !core.motion.reduced()) {
                        getCompletionConfetti().burst(notice, 280);
                    }
                });
                completionNoticeTimer = window.setTimeout(() => {
                    hideCompletionPopup();
                }, 4000);
            }

            function showModeCompletionNotice(mode) {
                const message = completionMessages[mode];
                // Completion is recorded even when the celebration popup is turned off.
                if (!message || !markCompletionNoticeShown(mode) || !state.settings.completionCelebration) {
                    return;
                }
                showCompletionPopup(message);
            }

            function applyKoreanVisibility(hasKorean) {
                document.body.classList.toggle("korean-visible", Boolean(hasKorean && state.koreanVisible));
            }

            function resetKoreanScroll(koreanWidget) {
                koreanWidget.scrollTop = 0;
                window.requestAnimationFrame(() => {
                    koreanWidget.scrollTo({ top: 0, behavior: "auto" });
                });
            }

            function getLinkHref(id) {
                const link = document.getElementById(id);
                return link ? link.href : null;
            }

            function navigateTo(id) {
                const link = document.getElementById(id);
                if (link && typeof link.click === "function") {
                    link.click();
                    return;
                }
                visitHref(getLinkHref(id));
            }

            function isModeTransitioning() {
                return Boolean(window.EnglishStudyModeTransitioning);
            }

            const studyModeButtons = [...document.querySelectorAll(".study-mode-button")];
            const modeTabs = document.querySelector(".study-mode-tabs");
            const syncModeIndicator = () => {
                if (modeTabs && !modeTabs.classList.contains("mode-indicator-reset")) {
                    core.motion.positionModeIndicator(modeTabs.querySelector(".active"));
                }
            };
            const modeIndicatorObserver = modeTabs && "ResizeObserver" in window
                ? new ResizeObserver(syncModeIndicator) : null;
            if (modeIndicatorObserver) {
                modeIndicatorObserver.observe(modeTabs);
                studyModeButtons.forEach((button) => modeIndicatorObserver.observe(button));
            }

            function navigateStudyMode(offset) {
                const modes = ["notes", "practice", "fill", "line"];
                const currentIndex = modes.indexOf(state.mode);
                if (currentIndex < 0) {
                    return;
                }
                const nextIndex = Math.min(Math.max(currentIndex + offset, 0), modes.length - 1);
                if (nextIndex === currentIndex) {
                    return;
                }
                const target = studyModeButtons[nextIndex];
                if (target && typeof target.click === "function") {
                    target.click();
                }
            }

            function handleCommonStudyShortcut(event) {
                if (shortcutsDialog.open || studyMore.open || themePicker.isOpen() || noticeBoard.isOpen()
                    || (event.target instanceof Element
                        && event.target.closest("button, a, summary, input[type='checkbox']")
                        && ["Enter", " ", "Tab"].includes(event.key))) {
                    return true;
                }
                if (!isAltShortcut(event)) {
                    return false;
                }
                if (event.code === "KeyF") {
                    event.preventDefault();
                    handleFullscreenToggle();
                    return true;
                }
                if (event.code === "Comma") {
                    event.preventDefault();
                    navigateStudyMode(-1);
                    return true;
                }
                if (event.code === "Period") {
                    event.preventDefault();
                    navigateStudyMode(1);
                    return true;
                }
                return false;
            }

            const studyMore = document.getElementById("studyMore");
            const studyMoreToggle = document.getElementById("studyMoreToggle");
            const studyShortcutsButton = document.getElementById("studyShortcutsButton");
            const studyThemeButton = document.getElementById("studyThemeButton");
            const shortcutsDialog = document.getElementById("shortcutsDialog");
            const shortcutsClose = document.getElementById("shortcutsClose");
            const completionCelebrationToggle = document.getElementById("completionCelebrationToggle");
            completionCelebrationToggle.checked = state.settings.completionCelebration;

            function handleCompletionCelebrationChange() {
                state.settings.completionCelebration = completionCelebrationToggle.checked;
                saveSettings(state.settings);
            }
            const themePicker = core.theme.createPicker({
                container: document.getElementById("page-root"),
                settings: state.settings,
                onChange: () => handleModeThemeChange(),
                onClose: restoreMenuFocus,
            });
            const noticeBoard = core.notices.setup(document.getElementById("page-root"), {
                onOpen: () => {
                    studyMore.open = false;
                },
            });

            function openThemePicker() {
                studyMore.open = false;
                themePicker.open();
            }

            function openShortcuts() {
                studyMore.open = false;
                shortcutsDialog.showModal();
            }

            function closeShortcuts() {
                shortcutsDialog.close();
            }

            function restoreMenuFocus() {
                if (studyMoreToggle.isConnected) {
                    studyMoreToggle.focus({ preventScroll: true });
                }
            }

            function handleMenuOutsideClick(event) {
                if (!studyMore.contains(event.target)) {
                    studyMore.open = false;
                }
            }

            function handleMenuKeydown(event) {
                if (event.key === "Escape" && studyMore.open) {
                    event.preventDefault();
                    event.stopPropagation();
                    studyMore.open = false;
                    restoreMenuFocus();
                }
            }

            function handleShortcutsBackdrop(event) {
                if (event.target !== shortcutsDialog) {
                    return;
                }
                const rect = shortcutsDialog.getBoundingClientRect();
                if (event.clientX < rect.left || event.clientX > rect.right
                    || event.clientY < rect.top || event.clientY > rect.bottom) {
                    closeShortcuts();
                }
            }

            studyShortcutsButton.addEventListener("click", openShortcuts);
            studyThemeButton.addEventListener("click", openThemePicker);
            shortcutsClose.addEventListener("click", closeShortcuts);
            shortcutsDialog.addEventListener("click", handleShortcutsBackdrop);
            shortcutsDialog.addEventListener("close", restoreMenuFocus);
            document.addEventListener("click", handleMenuOutsideClick);
            document.addEventListener("keydown", handleMenuKeydown, true);
            completionCelebrationToggle.addEventListener("change", handleCompletionCelebrationChange);

            const fullscreenToggle = document.getElementById("fullscreenToggle");
            let studyFullscreenActive = Boolean(carriedView && carriedView.fullscreen);

            function isStudyFullscreen() {
                return studyFullscreenActive;
            }

            function updateFullscreenToggle() {
                if (!fullscreenToggle) {
                    return;
                }
                const active = isStudyFullscreen();
                document.body.classList.toggle("study-fullscreen-active", active);
                fullscreenToggle.setAttribute("aria-pressed", String(active));
                fullscreenToggle.title = active ? "전체화면 종료" : "전체화면";
                fullscreenToggle.querySelector("use").setAttribute("href", active ? "#icon-minimize" : "#icon-maximize");
            }

            function handleFullscreenToggle() {
                if (!fullscreenToggle) {
                    return;
                }
                studyFullscreenActive = !studyFullscreenActive;
                updateFullscreenToggle();
            }

            // The header and controls rows animate between a measured length and 0; `auto` cannot interpolate and would snap.
            const studyContainer = document.querySelector(".study-container");
            const studyHeader = document.querySelector(".study-title-wrapper");
            const studyControls = document.querySelector(".study-container .controls");
            const headerSizeObserver = studyContainer && studyHeader && studyControls && "ResizeObserver" in window
                ? new ResizeObserver(() => {
                    // Re-measuring is not a fullscreen toggle: apply the new row sizes without the slow slide.
                    studyContainer.style.setProperty("--bars-motion", "0s");
                    studyContainer.style.setProperty("--study-header-height", `${studyHeader.offsetHeight}px`);
                    studyContainer.style.setProperty("--study-controls-height", `${studyControls.offsetHeight}px`);
                    void studyContainer.offsetHeight;
                    studyContainer.style.removeProperty("--bars-motion");
                })
                : null;
            if (headerSizeObserver) {
                headerSizeObserver.observe(studyHeader);
                headerSizeObserver.observe(studyControls);
            }

            if (fullscreenToggle) {
                fullscreenToggle.addEventListener("click", handleFullscreenToggle);
                updateFullscreenToggle();
            }

            function initializeNotesMode() {
                document.body.classList.remove("hide-upcoming", "korean-visible", "line-mode-active");
                const textDisplay = document.getElementById("text-display");
                const switchContainer = document.getElementById("switchContainer");
                const koreanWidget = document.getElementById("korean-widget");
                const cursor = document.getElementById("cursor");
                const englishText = (state.text.english_content || "").replace(/\*\*/g, "");
                const koreanText = state.text.korean_content || "";
                const notesProgress = getTextProgress().notes || {};

                cursor.style.opacity = "0";
                koreanWidget.textContent = "";
                const koreanSentences = [];
                if (koreanText) {
                    getTranslationLines(state.text.line_pairs || [], koreanText).forEach((sentence) => {
                        const span = document.createElement("span");
                        span.innerText = sentence;
                        koreanWidget.appendChild(span);
                        koreanSentences.push(span);
                    });
                }

                function highlightKoreanSentence(index) {
                    koreanSentences.forEach((span, spanIndex) => {
                        span.classList.toggle("highlight", spanIndex === index);
                    });
                    const target = koreanSentences[index];
                    if (target && document.body.classList.contains("korean-visible")) {
                        target.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
                    }
                }

                const annotationController = window.EnglishStudyAnnotations.createController({
                    textDisplay,
                    switchContainer,
                    textPath: state.text.text_path,
                    text: englishText,
                    sentences: getEnglishLineBoundaries(state.text.line_pairs || [], englishText),
                    lineBreaks: state.text.line_breaks || [],
                    onSentenceChange: highlightKoreanSentence,
                });
                if (koreanText) {
                    switchContainer.insertAdjacentHTML("afterbegin", '<div class="switch-group"><label class="switch"><input type="checkbox" id="toggle-korean"><span class="slider"></span></label><label for="toggle-korean" class="switch-label">한글</label></div>');
                }
                const koreanToggle = document.getElementById("toggle-korean");

                function persistNotesProgress() {
                    saveTextProgress("notes", { koreanVisible: state.koreanVisible });
                }

                function syncKoreanVisibility() {
                    applyKoreanVisibility(koreanText);
                    if (koreanToggle) {
                        koreanToggle.checked = Boolean(state.koreanVisible);
                    }
                }

                function toggleKoreanVisibility() {
                    if (!koreanText) {
                        return;
                    }
                    state.koreanVisible = !state.koreanVisible;
                    syncKoreanVisibility();
                    if (state.koreanVisible) {
                        resetKoreanScroll(koreanWidget);
                    }
                    persistNotesProgress();
                }

                if (typeof notesProgress.koreanVisible === "boolean") {
                    state.koreanVisible = notesProgress.koreanVisible;
                }
                syncKoreanVisibility();
                if (koreanToggle) {
                    koreanToggle.addEventListener("change", toggleKoreanVisibility);
                }
                // Physical keys, so the shortcuts still work while a Korean IME is active.
                const annotationShortcuts = {
                    KeyU: "underline",
                    KeyH: "highlight",
                    KeyS: "box",
                };

                function handleKeydown(event) {
                    if (annotationController.hasOpenDialog()) {
                        return;
                    }
                    if (handleCommonStudyShortcut(event)) {
                        return;
                    }
                    const target = event.target;
                    const isTyping = target instanceof HTMLElement
                        && (target.matches("input, textarea, select") || target.isContentEditable);
                    if (isAltShortcut(event) && !event.repeat) {
                        if (event.code === "KeyD" && !isTyping) {
                            event.preventDefault();
                            annotationController.requestClearAllAnnotations();
                            return;
                        }
                        if (event.code === "KeyE") {
                            event.preventDefault();
                            navigateTo("backLink");
                            return;
                        }
                        if (event.code === "KeyK" && !isTyping) {
                            event.preventDefault();
                            toggleKoreanVisibility();
                            return;
                        }
                    }
                    const acceptsAnnotationShortcut = !event.ctrlKey
                        && !event.metaKey
                        && !event.altKey
                        && !event.shiftKey
                        && !event.repeat
                        && !isTyping;
                    if (event.code === "KeyD" && acceptsAnnotationShortcut) {
                        event.preventDefault();
                        annotationController.removeSelectedAnnotations();
                        return;
                    }
                    const annotationType = annotationShortcuts[event.code];
                    if (annotationType && acceptsAnnotationShortcut) {
                        event.preventDefault();
                        annotationController.applyAnnotation(annotationType);
                        return;
                    }
                    if (!event.ctrlKey) {
                        return;
                    }
                    if (event.key === "ArrowLeft" && getLinkHref("previousTextLink")) {
                        event.preventDefault();
                        navigateTo("previousTextLink");
                    } else if (event.key === "ArrowRight" && getLinkHref("nextTextLink")) {
                        event.preventDefault();
                        navigateTo("nextTextLink");
                    }
                }

                document.addEventListener("keydown", handleKeydown);
                cleanup = () => {
                    annotationController.destroy();
                    if (koreanToggle) {
                        koreanToggle.removeEventListener("change", toggleKoreanVisibility);
                    }
                    document.removeEventListener("keydown", handleKeydown);
                };
                persistCurrentMode = persistNotesProgress;
            }

            function initializePracticeMode() {
                const englishText = (state.text.english_content || "").replace(/\*\*/g, "");
                const koreanText = state.text.korean_content || "";
                const linePairs = state.text.line_pairs || [];
                const textDisplay = document.getElementById("text-display");
                const switchContainer = document.getElementById("switchContainer");
                const koreanWidget = document.getElementById("korean-widget");
                const cursor = document.getElementById("cursor");

                switchContainer.innerHTML = `
                    <button type="button" class="btn btn-sm" id="practiceResetButton" aria-label="초기화" title="초기화">${core.icon("rotate-ccw")}<span class="reset-label">초기화</span></button>
                    ${koreanText ? '<div class="switch-group"><label class="switch"><input type="checkbox" id="toggle-korean"><span class="slider"></span></label><label for="toggle-korean" class="switch-label">한글</label></div>' : ''}
                    <div class="switch-group">
                        <label class="switch"><input type="checkbox" id="toggle-visibility"><span class="slider"></span></label>
                        <label for="toggle-visibility" class="switch-label">미리보기</label>
                    </div>
                    <div class="switch-group">
                        <label class="switch"><input type="checkbox" id="toggle-partial-preview"><span class="slider"></span></label>
                        <label for="toggle-partial-preview" class="switch-label">일부 미리보기</label>
                    </div>
                `;

                const visibilityToggle = document.getElementById("toggle-visibility");
                const partialPreviewToggle = document.getElementById("toggle-partial-preview");
                const koreanToggle = document.getElementById("toggle-korean");
                const resetButton = document.getElementById("practiceResetButton");
                const resetDialog = window.EnglishStudy.dialog.confirm({
                    container: switchContainer,
                    title: "글쓰기 초기화",
                    description: "이 글에 입력한 내용을 모두 지우고 처음부터 다시 시작합니다. 지운 내용은 되돌릴 수 없습니다.",
                    confirmLabel: "초기화",
                    onConfirm: resetPractice,
                    onClose: () => textDisplay.focus(),
                });

                visibilityToggle.checked = state.settings.practiceReveal;
                partialPreviewToggle.checked = state.settings.practiceWordHint;
                document.body.classList.toggle("hide-upcoming", !state.settings.practiceReveal);

                const punctuationToSkip = '!"#$%&\\\'()*+,-./:;<=>?@[\\]^_`{|}~\n\t';
                const characters = [];
                const koreanSentences = [];
                const englishBoundaries = getEnglishLineBoundaries(linePairs, englishText);
                const practiceProgress = getTextProgress().practice || {};
                const typedCharacters = Array.isArray(practiceProgress.typedCharacters)
                    ? [...practiceProgress.typedCharacters]
                    : [];
                let currentIndex = 0;
                let cursorFrame = null;
                let cursorIdleTimer = null;
                let lastCursorTop = null;
                // What 미리보기 was before 일부 미리보기 turned it off, restored when the hint is turned off again.
                let revealBeforeWordHint = false;
                let resizeObserver = null;
                let activeCharacter = null;
                let activeKoreanSentenceIndex = -1;
                const previewedCharacters = new Set();

                cursor.style.opacity = "0";
                cursor.style.transform = "translate3d(0, 0, 0)";

                const textFragment = document.createDocumentFragment();
                const lineBreaks = state.text.line_breaks || [];
                englishText.split("").forEach((char, index) => {
                    appendLineBreaks(textFragment, lineBreaks, index);
                    const span = document.createElement("span");
                    span.textContent = char;
                    textFragment.appendChild(span);
                    characters.push(span);
                });
                textDisplay.appendChild(textFragment);
                textDisplay.appendChild(cursor);

                if (koreanText) {
                    getTranslationLines(linePairs, koreanText).forEach((sentence) => {
                        const span = document.createElement("span");
                        span.innerText = sentence;
                        koreanWidget.appendChild(span);
                        koreanSentences.push(span);
                    });
                }

                function updateKoreanToggle() {
                    if (!koreanToggle) {
                        return;
                    }
                    koreanToggle.classList.toggle("active", Boolean(state.koreanVisible));
                    koreanToggle.checked = Boolean(state.koreanVisible);
                    koreanToggle.setAttribute("aria-pressed", String(Boolean(state.koreanVisible)));
                }

                function toggleKoreanVisibility() {
                    if (!koreanText) {
                        return;
                    }
                    state.koreanVisible = !state.koreanVisible;
                    applyKoreanVisibility(koreanText);
                    updateKoreanToggle();
                    if (state.koreanVisible) {
                        resetKoreanScroll(koreanWidget);
                    }
                    scheduleCursorUpdate();
                    persistPracticeProgress();
                }

                function updateKoreanHighlight() {
                    if (!koreanSentences.length || !englishBoundaries.length) {
                        return;
                    }
                    const sentenceIndex = findSentenceIndex(englishBoundaries, currentIndex);
                    if (sentenceIndex < 0) {
                        return;
                    }
                    if (activeKoreanSentenceIndex !== sentenceIndex) {
                        if (koreanSentences[activeKoreanSentenceIndex]) {
                            koreanSentences[activeKoreanSentenceIndex].classList.remove("highlight");
                        }
                        if (koreanSentences[sentenceIndex]) {
                            koreanSentences[sentenceIndex].classList.add("highlight");
                        }
                        activeKoreanSentenceIndex = sentenceIndex;
                    }
                    if (document.body.classList.contains("korean-visible") && koreanSentences[sentenceIndex]) {
                        koreanSentences[sentenceIndex].scrollIntoView({ behavior: scrollBehavior(), block: "center" });
                    }
                }

                function isUntypableCharacter(char) {
                    if (!char) {
                        return false;
                    }
                    const charCode = char.charCodeAt(0);
                    return charCode > 126 || (charCode < 32 && charCode !== 9 && charCode !== 10);
                }

                function isSkippedCharacter(index) {
                    if (index < 0 || index >= englishText.length) {
                        return false;
                    }
                    const char = englishText[index];
                    return isUntypableCharacter(char) || punctuationToSkip.includes(char);
                }

                function markCharacterCorrect(index) {
                    if (!characters[index]) {
                        return;
                    }
                    characters[index].textContent = englishText[index];
                    characters[index].classList.remove("incorrect");
                    characters[index].classList.add("correct");
                }

                function skipAutoCharacters() {
                    while (currentIndex < characters.length && isSkippedCharacter(currentIndex)) {
                        markCharacterCorrect(currentIndex);
                        typedCharacters[currentIndex] = null;
                        currentIndex += 1;
                    }
                }

                function clearPartialPreview() {
                    previewedCharacters.forEach((span) => span.classList.remove("partial-preview-active"));
                    previewedCharacters.clear();
                }

                function addPartialPreview(index) {
                    const span = characters[index];
                    if (!span) {
                        return;
                    }
                    span.classList.add("partial-preview-active");
                    previewedCharacters.add(span);
                }

                function updatePartialPreview() {
                    clearPartialPreview();
                    if (!state.settings.practiceWordHint) {
                        return;
                    }
                    addPartialPreview(currentIndex);
                    let start = currentIndex;
                    while (start < englishText.length && /\s/.test(englishText[start])) {
                        start += 1;
                    }
                    if (start >= englishText.length) {
                        return;
                    }
                    let end = start;
                    while (end < englishText.length && !/\s/.test(englishText[end])) {
                        end += 1;
                    }
                    for (let index = start; index < end; index += 1) {
                        addPartialPreview(index);
                    }
                }

                function getCharacterRect(span) {
                    const rects = span.getClientRects();
                    if (rects.length) {
                        return rects[rects.length - 1];
                    }
                    return span.getBoundingClientRect();
                }

                function getCursorTarget() {
                    if (characters[currentIndex]) {
                        const span = characters[currentIndex];
                        const rect = getCharacterRect(span);
                        const containerRect = textDisplay.getBoundingClientRect();
                        const height = rect.height || Number.parseFloat(getComputedStyle(textDisplay).lineHeight) || 24;
                        return {
                            left: rect.left - containerRect.left + textDisplay.scrollLeft,
                            top: rect.top - containerRect.top + textDisplay.scrollTop,
                            height,
                        };
                    }

                    if (characters.length) {
                        const span = characters[characters.length - 1];
                        const rect = getCharacterRect(span);
                        const containerRect = textDisplay.getBoundingClientRect();
                        const height = rect.height || Number.parseFloat(getComputedStyle(textDisplay).lineHeight) || 24;
                        return {
                            left: rect.right - containerRect.left + textDisplay.scrollLeft,
                            top: rect.top - containerRect.top + textDisplay.scrollTop,
                            height,
                        };
                    }

                    return null;
                }

                function updateCursor(show) {
                    if (!show) {
                        cursor.style.opacity = "0";
                        return;
                    }

                    const nextActiveCharacter = characters[currentIndex] || null;
                    if (activeCharacter !== nextActiveCharacter) {
                        if (activeCharacter) {
                            activeCharacter.classList.remove("current");
                        }
                        if (nextActiveCharacter) {
                            nextActiveCharacter.classList.add("current");
                        }
                        activeCharacter = nextActiveCharacter;
                    }

                    const target = getCursorTarget();
                    if (!target) {
                        cursor.style.opacity = "0";
                        return;
                    }

                    const cursorHeight = Math.max(12, target.height * 0.8);
                    const cursorTop = target.top + (target.height - cursorHeight) / 2;
                    const cursorLeft = target.left;
                    cursor.classList.toggle("cursor-jump", lastCursorTop === null || Math.abs(cursorTop - lastCursorTop) > 1);
                    lastCursorTop = cursorTop;
                    cursor.style.height = `${cursorHeight}px`;
                    cursor.style.transform = `translate3d(${cursorLeft}px, ${cursorTop}px, 0)`;
                    cursor.style.opacity = "1";
                    // Blink only while the learner pauses.
                    cursor.classList.remove("idle");
                    window.clearTimeout(cursorIdleTimer);
                    cursorIdleTimer = window.setTimeout(() => cursor.classList.add("idle"), 600);
                    updatePartialPreview();
                }

                function scheduleCursorUpdate() {
                    if (cursorFrame !== null) {
                        return;
                    }
                    cursorFrame = requestAnimationFrame(() => {
                        cursorFrame = null;
                        updateCursor(true);
                    });
                }

                function persistPracticeProgress() {
                    saveTextProgress("practice", {
                        currentIndex,
                        typedCharacters,
                        koreanVisible: state.koreanVisible,
                    });
                }

                function updateResetButton() {
                    resetButton.disabled = !typedCharacters.some((value) => value != null);
                }

                function requestReset() {
                    if (resetButton.disabled) {
                        return;
                    }
                    resetDialog.open();
                }

                function resetPractice() {
                    characters.forEach((span, index) => {
                        span.classList.remove("correct", "incorrect", "missed");
                        span.textContent = englishText[index];
                    });
                    typedCharacters.length = 0;
                    currentIndex = 0;
                    skipAutoCharacters();
                    clearCompletionNotice("practice");
                    textDisplay.scrollTop = 0;
                    refreshPracticeView();
                    textDisplay.focus();
                }

                function refreshPracticeView() {
                    document.body.classList.toggle("hide-upcoming", !state.settings.practiceReveal);
                    updateKoreanHighlight();
                    updateCursor(true);
                    updateResetButton();
                    persistPracticeProgress();
                }

                function checkPracticeCompletion() {
                    if (characters.length > 0 && currentIndex >= characters.length) {
                        showModeCompletionNotice("practice");
                    }
                }

                function syncPracticePreviewToggles() {
                    visibilityToggle.checked = state.settings.practiceReveal;
                    partialPreviewToggle.checked = state.settings.practiceWordHint;
                    document.body.classList.toggle("hide-upcoming", !state.settings.practiceReveal);
                }

                function setPracticePreviewSettings(nextSettings) {
                    if (Object.prototype.hasOwnProperty.call(nextSettings, "practiceWordHint")) {
                        const wordHint = Boolean(nextSettings.practiceWordHint);
                        if (wordHint !== Boolean(state.settings.practiceWordHint)) {
                            if (wordHint) {
                                revealBeforeWordHint = Boolean(state.settings.practiceReveal);
                                state.settings.practiceReveal = false;
                            } else {
                                state.settings.practiceReveal = revealBeforeWordHint;
                            }
                            state.settings.practiceWordHint = wordHint;
                        }
                    }
                    if (Object.prototype.hasOwnProperty.call(nextSettings, "practiceReveal")) {
                        state.settings.practiceReveal = Boolean(nextSettings.practiceReveal);
                        if (state.settings.practiceReveal) {
                            state.settings.practiceWordHint = false;
                        }
                    }
                    syncPracticePreviewToggles();
                    saveSettings(state.settings);
                    refreshPracticeView();
                }

                function handleScroll() {
                    scheduleCursorUpdate();
                }

                function handleKeydown(event) {
                    if (resetDialog.isOpen()) {
                        return;
                    }
                    if (handleCommonStudyShortcut(event)) {
                        return;
                    }
                    if (isAltShortcut(event)) {
                        if (event.code === "KeyE") {
                            event.preventDefault();
                            navigateTo("backLink");
                            return;
                        }
                        if (event.code === "KeyK") {
                            event.preventDefault();
                            toggleKoreanVisibility();
                            return;
                        }
                        if (event.code === "KeyO") {
                            event.preventDefault();
                            setPracticePreviewSettings({
                                practiceReveal: !state.settings.practiceReveal,
                            });
                            return;
                        }
                        if (event.code === "KeyH") {
                            event.preventDefault();
                            setPracticePreviewSettings({
                                practiceWordHint: !state.settings.practiceWordHint,
                            });
                            return;
                        }
                    }

                    if (event.ctrlKey) {
                        if (event.key === "ArrowLeft" && getLinkHref("previousTextLink")) {
                            event.preventDefault();
                            navigateTo("previousTextLink");
                        }
                        if (event.key === "ArrowRight" && getLinkHref("nextTextLink")) {
                            event.preventDefault();
                            navigateTo("nextTextLink");
                        }
                        return;
                    }

                    if (event.metaKey || event.altKey) {
                        return;
                    }

                    if (event.key === "Backspace") {
                        event.preventDefault();
                        if (currentIndex > 0) {
                            do {
                                currentIndex -= 1;
                                const span = characters[currentIndex];
                                span.classList.remove("correct", "incorrect", "missed");
                                span.textContent = englishText[currentIndex];
                                typedCharacters[currentIndex] = null;
                            } while (currentIndex > 0 && isSkippedCharacter(currentIndex - 1));
                        }
                        refreshPracticeView();
                        return;
                    }

                    if (event.key.length !== 1) {
                        return;
                    }

                    event.preventDefault();
                    skipAutoCharacters();
                    if (currentIndex >= characters.length) {
                        refreshPracticeView();
                        checkPracticeCompletion();
                        return;
                    }

                    const span = characters[currentIndex];
                    const correctChar = englishText[currentIndex];
                    if (event.key.toLowerCase() === correctChar.toLowerCase()) {
                        span.textContent = correctChar;
                        span.classList.remove("incorrect");
                        span.classList.add("correct");
                        typedCharacters[currentIndex] = correctChar;
                        currentIndex += 1;
                    } else if (correctChar !== " " && event.key !== " ") {
                        span.textContent = event.key;
                        span.classList.add("incorrect", "missed");
                        typedCharacters[currentIndex] = event.key;
                        currentIndex += 1;
                    }

                    skipAutoCharacters();
                    if (currentIndex < characters.length) {
                        characters[currentIndex].scrollIntoView({ behavior: scrollBehavior(), block: "center" });
                    }
                    refreshPracticeView();
                    checkPracticeCompletion();
                }

                function handleVisibilityChange() {
                    setPracticePreviewSettings({
                        practiceReveal: visibilityToggle.checked,
                    });
                }

                function handlePartialPreviewChange() {
                    setPracticePreviewSettings({
                        practiceWordHint: partialPreviewToggle.checked,
                    });
                }

                if (state.settings.practiceReveal && state.settings.practiceWordHint) {
                    state.settings.practiceWordHint = false;
                    saveSettings(state.settings);
                }
                syncPracticePreviewToggles();
                visibilityToggle.addEventListener("change", handleVisibilityChange);
                partialPreviewToggle.addEventListener("change", handlePartialPreviewChange);
                resetButton.addEventListener("click", requestReset);
                if (koreanToggle) {
                    koreanToggle.addEventListener("change", toggleKoreanVisibility);
                }
                textDisplay.addEventListener("scroll", handleScroll);
                document.addEventListener("keydown", handleKeydown);

                if ("ResizeObserver" in window) {
                    resizeObserver = new ResizeObserver(scheduleCursorUpdate);
                    resizeObserver.observe(textDisplay);
                }

                applyKoreanVisibility(koreanText);
                if (typeof practiceProgress.koreanVisible === "boolean") {
                    state.koreanVisible = practiceProgress.koreanVisible;
                    applyKoreanVisibility(koreanText);
                }
                updateKoreanToggle();
                if (Array.isArray(practiceProgress.typedCharacters)) {
                    currentIndex = Math.min(
                        Number.isInteger(practiceProgress.currentIndex) ? practiceProgress.currentIndex : 0,
                        characters.length,
                    );
                    for (let index = 0; index < currentIndex; index += 1) {
                        const span = characters[index];
                        if (!span) {
                            continue;
                        }
                        const typedValue = typedCharacters[index];
                        const correctChar = englishText[index];

                        if (typedValue != null) {
                            const normalizedTypedValue = String(typedValue);
                            if (normalizedTypedValue.toLowerCase() === correctChar.toLowerCase()) {
                                span.textContent = correctChar;
                                span.classList.add("correct");
                            } else {
                                span.textContent = normalizedTypedValue;
                                span.classList.add("incorrect");
                            }
                        } else if (isSkippedCharacter(index)) {
                            markCharacterCorrect(index);
                        }
                    }
                }
                skipAutoCharacters();
                updateResetButton();
                updateKoreanHighlight();
                if (state.koreanVisible) {
                    resetKoreanScroll(koreanWidget);
                }
                updateCursor(false);
                scheduleCursorUpdate();
                if (!isModeTransitioning()) {
                    textDisplay.focus();
                }

                cleanup = () => {
                    persistPracticeProgress();
                    if (cursorFrame !== null) {
                        cancelAnimationFrame(cursorFrame);
                    }
                    window.clearTimeout(cursorIdleTimer);
                    cursor.classList.remove("idle", "cursor-jump");
                    if (resizeObserver) {
                        resizeObserver.disconnect();
                    }
                    visibilityToggle.removeEventListener("change", handleVisibilityChange);
                    partialPreviewToggle.removeEventListener("change", handlePartialPreviewChange);
                    resetButton.removeEventListener("click", requestReset);
                    resetDialog.destroy();
                    if (koreanToggle) {
                        koreanToggle.removeEventListener("change", toggleKoreanVisibility);
                    }
                    textDisplay.removeEventListener("scroll", handleScroll);
                    document.removeEventListener("keydown", handleKeydown);
                };
                persistCurrentMode = persistPracticeProgress;
            }

            function initializeFillMode() {
                document.body.classList.remove("hide-upcoming");
                const originalTextContent = state.text.english_content || "";
                const koreanText = state.text.korean_content || "";
                const linePairs = state.text.line_pairs || [];
                const textDisplay = document.getElementById("text-display");
                const switchContainer = document.getElementById("switchContainer");
                const koreanWidget = document.getElementById("korean-widget");
                const cursor = document.getElementById("cursor");
                cursor.style.opacity = "0";

                switchContainer.innerHTML = `
                    <span class="fill-score" id="fillScore" aria-live="polite"></span>
                    <button type="button" class="btn btn-sm" id="fillResetButton" aria-label="초기화" title="초기화">${core.icon("rotate-ccw")}<span class="reset-label">초기화</span></button>
                    ${koreanText ? '<div class="switch-group"><label class="switch"><input type="checkbox" id="toggle-korean"><span class="slider"></span></label><label for="toggle-korean" class="switch-label">한글</label></div>' : ''}
                    <div class="switch-group">
                        <label class="switch"><input type="checkbox" id="toggle-preview"><span class="slider"></span></label>
                        <label for="toggle-preview" class="switch-label">미리보기</label>
                    </div>
                    <div class="switch-group">
                        <label class="switch"><input type="checkbox" id="toggle-first-letter"><span class="slider"></span></label>
                        <label for="toggle-first-letter" class="switch-label">앞글자만 보기</label>
                    </div>
                `;

                const previewToggle = document.getElementById("toggle-preview");
                const firstLetterToggle = document.getElementById("toggle-first-letter");
                const koreanToggle = document.getElementById("toggle-korean");
                const resetButton = document.getElementById("fillResetButton");
                const fillScore = document.getElementById("fillScore");
                const resetDialog = window.EnglishStudy.dialog.confirm({
                    container: switchContainer,
                    title: "단어 채우기 초기화",
                    description: "이 글에 입력한 단어를 모두 지우고 처음부터 다시 시작합니다. 지운 내용은 되돌릴 수 없습니다.",
                    confirmLabel: "초기화",
                    onConfirm: resetBlanks,
                });
                const fillProgress = getTextProgress().fill || {};

                previewToggle.checked = state.settings.fillPreview;
                firstLetterToggle.checked = state.settings.fillFirstLetter;

                const blanks = [];
                const koreanSentences = [];
                const engBoundaries = getEnglishLineBoundaries(linePairs, originalTextContent.replace(/\*\*/g, ""));
                const engToKorMap = engBoundaries.map((_, index) => index);
                let currentBlankIndex = -1;

                if (koreanText) {
                    getTranslationLines(linePairs, koreanText).forEach((sentence, index) => {
                        const span = document.createElement("span");
                        span.innerText = sentence;
                        span.dataset.korIndex = String(index);
                        koreanWidget.appendChild(span);
                        koreanSentences.push(span);
                    });
                }

                function updateKoreanToggle() {
                    if (!koreanToggle) {
                        return;
                    }
                    koreanToggle.classList.toggle("active", Boolean(state.koreanVisible));
                    koreanToggle.checked = Boolean(state.koreanVisible);
                    koreanToggle.setAttribute("aria-pressed", String(Boolean(state.koreanVisible)));
                }

                function toggleKoreanVisibility() {
                    if (!koreanText) {
                        return;
                    }
                    state.koreanVisible = !state.koreanVisible;
                    applyKoreanVisibility(koreanText);
                    updateKoreanToggle();
                    updateKoreanHighlight(false);
                    if (state.koreanVisible) {
                        resetKoreanScroll(koreanWidget);
                    }
                    persistFillProgress();
                }

                function updateKoreanHighlight(shouldScroll = true) {
                    if (!koreanSentences.length || currentBlankIndex < 0 || currentBlankIndex >= blanks.length) {
                        return;
                    }

                    const currentBlank = blanks[currentBlankIndex];
                    const engIndex = Number.parseInt(currentBlank.dataset.engSentenceIndex || "-1", 10);
                    if (Number.isNaN(engIndex) || engIndex < 0) {
                        return;
                    }

                    const korIndex = engToKorMap[engIndex];
                    if (korIndex === undefined || korIndex >= koreanSentences.length) {
                        return;
                    }

                    koreanSentences.forEach((span, index) => {
                        span.classList.toggle("highlight", index === korIndex);
                    });

                    if (shouldScroll && document.body.classList.contains("korean-visible")) {
                        koreanSentences[korIndex].scrollIntoView({ behavior: scrollBehavior(), block: "center" });
                    }
                }

                function updatePreview() {
                    const activeInput = currentBlankIndex >= 0 ? blanks[currentBlankIndex] : null;
                    blanks.forEach((input) => {
                        const wrapper = input.parentElement;
                        const previewSpan = wrapper.querySelector(".preview-span");
                        const showPreview = input === activeInput && (state.settings.fillPreview || state.settings.fillFirstLetter);
                        // Hidden previews keep their text so the overlay can fade out.
                        if (showPreview) {
                            previewSpan.innerText = state.settings.fillFirstLetter
                                ? (input.dataset.correct || "").charAt(0)
                                : (input.dataset.correct || "");
                        }
                        wrapper.classList.toggle("preview-mode", showPreview);
                        input.classList.toggle("active", input === activeInput);
                        input.readOnly = showPreview;
                    });
                    persistFillProgress();
                }

                function persistFillProgress() {
                    saveTextProgress("fill", {
                        values: blanks.map((input) => input.value || ""),
                        // Leaving the blanks (blur, mode tab click) keeps the last resume point.
                        currentBlankIndex: currentBlankIndex >= 0 ? currentBlankIndex : (state.progress.fill || {}).currentBlankIndex,
                        koreanVisible: state.koreanVisible,
                    });
                }

                function updateResetButton() {
                    resetButton.disabled = !blanks.some((input) => input.value);
                }

                function requestReset() {
                    if (resetButton.disabled) {
                        return;
                    }
                    resetDialog.open();
                }

                function resetBlanks() {
                    blanks.forEach((input) => {
                        input.value = "";
                        input.classList.remove("correct", "incorrect", "just-solved");
                    });
                    clearCompletionNotice("fill");
                    updateResetButton();
                    updateScore();
                    if (blanks.length) {
                        focusAndScroll(0);
                    } else {
                        persistFillProgress();
                    }
                }

                function focusAndScroll(index) {
                    if (index >= 0 && index < blanks.length) {
                        currentBlankIndex = index;
                        const input = blanks[index];
                        input.focus();
                        input.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
                        updatePreview();
                        updateKoreanHighlight();
                    }
                }

                function renderText() {
                    textDisplay.innerHTML = "";
                    const lineBreaks = state.text.line_breaks || [];
                    const blankRegex = /\*\*(.*?)\*\*/g;
                    let match;
                    let lastIndex = 0;
                    let plainTextCursor = 0;

                    while ((match = blankRegex.exec(originalTextContent)) !== null) {
                        const precedingText = originalTextContent.substring(lastIndex, match.index);
                        if (precedingText) {
                            appendTextWithLineBreaks(textDisplay, precedingText, plainTextCursor, lineBreaks);
                            plainTextCursor += precedingText.length;
                        }

                        const word = match[1];
                        const wrapper = document.createElement("span");
                        wrapper.classList.add("blank-wrapper");

                        const input = document.createElement("input");
                        input.type = "text";
                        input.classList.add("blank-input");
                        input.dataset.correct = word;
                        input.style.width = `${Math.max(1, word.length) * 1.1}ch`;

                        let sentenceIndex = engBoundaries.findIndex((boundary) => plainTextCursor < boundary.end);
                        if (sentenceIndex === -1) {
                            sentenceIndex = engBoundaries.length ? engBoundaries.length - 1 : 0;
                        }
                        input.dataset.engSentenceIndex = String(sentenceIndex);

                        const previewSpan = document.createElement("span");
                        previewSpan.classList.add("preview-span");

                        wrapper.appendChild(input);
                        wrapper.appendChild(previewSpan);
                        appendLineBreaks(textDisplay, lineBreaks, plainTextCursor);
                        textDisplay.appendChild(wrapper);
                        blanks.push(input);

                        lastIndex = blankRegex.lastIndex;
                        plainTextCursor += word.length;
                    }

                    if (lastIndex < originalTextContent.length) {
                        appendTextWithLineBreaks(textDisplay, originalTextContent.substring(lastIndex), plainTextCursor, lineBreaks);
                    }
                }

                function isBlankCorrect(input) {
                    return normalizeAnswer(input.value || "") === normalizeAnswer(input.dataset.correct || "");
                }

                // While typing, a correct beginning of the answer stays neutral instead of red.
                function updateBlankState(input, settled) {
                    const value = normalizeAnswer(input.value || "");
                    const correct = isBlankCorrect(input);
                    const pending = !settled && normalizeAnswer(input.dataset.correct || "").startsWith(value);
                    // A blank solved by typing gets a short pop; restoring saved answers stays still.
                    input.classList.toggle("just-solved", correct && (input.classList.contains("just-solved")
                        || (!settled && !input.classList.contains("correct"))));
                    input.classList.toggle("correct", correct);
                    input.classList.toggle("incorrect", Boolean(value) && !correct && !pending);
                }

                function updateScore() {
                    fillScore.hidden = !blanks.length;
                    fillScore.textContent = `정답 ${blanks.filter(isBlankCorrect).length}/${blanks.length}`;
                }

                function findNextUnsolvedBlank() {
                    const start = currentBlankIndex < 0 ? -1 : currentBlankIndex;
                    for (let step = 1; step <= blanks.length; step += 1) {
                        const index = (start + step) % blanks.length;
                        if (!isBlankCorrect(blanks[index])) {
                            return index;
                        }
                    }
                    return -1;
                }

                function handleInput(event) {
                    const input = event.target;
                    if (!input.classList.contains("blank-input")) {
                        return;
                    }
                    updateBlankState(input, false);
                    updateScore();
                    updateResetButton();
                    persistFillProgress();
                    checkFillCompletion();
                }

                function checkFillCompletion() {
                    if (blanks.length > 0 && blanks.every(isBlankCorrect)) {
                        showModeCompletionNotice("fill");
                    }
                }

                function handleFocus(event) {
                    if (!event.target.classList.contains("blank-input")) {
                        return;
                    }
                    currentBlankIndex = blanks.indexOf(event.target);
                    updatePreview();
                    updateKoreanHighlight();
                }

                function handleBlur(event) {
                    if (!event.target.classList.contains("blank-input")) {
                        return;
                    }
                    updateBlankState(event.target, true);
                    setTimeout(() => {
                        if (!textDisplay.contains(document.activeElement)) {
                            currentBlankIndex = -1;
                            updatePreview();
                        }
                    }, 0);
                }

                function handleKeydown(event) {
                    if (resetDialog.isOpen()) {
                        return;
                    }
                    if (handleCommonStudyShortcut(event)) {
                        return;
                    }
                    if (isAltShortcut(event)) {
                        if (event.code === "KeyE") {
                            event.preventDefault();
                            navigateTo("backLink");
                            return;
                        }
                        if (event.code === "KeyK") {
                            event.preventDefault();
                            toggleKoreanVisibility();
                            return;
                        }
                        if (event.code === "KeyH") {
                            event.preventDefault();
                            state.settings.fillPreview = !state.settings.fillPreview;
                            if (state.settings.fillPreview) {
                                state.settings.fillFirstLetter = false;
                            }
                            previewToggle.checked = state.settings.fillPreview;
                            firstLetterToggle.checked = state.settings.fillFirstLetter;
                            saveSettings(state.settings);
                            updatePreview();
                            return;
                        }
                        if (event.code === "KeyI") {
                            event.preventDefault();
                            state.settings.fillFirstLetter = !state.settings.fillFirstLetter;
                            if (state.settings.fillFirstLetter) {
                                state.settings.fillPreview = false;
                            }
                            previewToggle.checked = state.settings.fillPreview;
                            firstLetterToggle.checked = state.settings.fillFirstLetter;
                            saveSettings(state.settings);
                            updatePreview();
                            return;
                        }
                    }
                    if (isAltShortcut(event)) {
                        if (event.key === "ArrowRight") {
                            event.preventDefault();
                            focusAndScroll(currentBlankIndex + 1);
                            return;
                        }
                        if (event.key === "ArrowLeft") {
                            event.preventDefault();
                            focusAndScroll(currentBlankIndex - 1);
                            return;
                        }
                    }

                    if (event.ctrlKey) {
                        if (event.key === "ArrowLeft" && getLinkHref("previousTextLink")) {
                            event.preventDefault();
                            navigateTo("previousTextLink");
                        }
                        if (event.key === "ArrowRight" && getLinkHref("nextTextLink")) {
                            event.preventDefault();
                            navigateTo("nextTextLink");
                        }
                        return;
                    }

                    if (event.key === "Enter" && !event.isComposing) {
                        event.preventDefault();
                        if (blanks[currentBlankIndex]) {
                            updateBlankState(blanks[currentBlankIndex], true);
                        }
                        focusAndScroll(findNextUnsolvedBlank());
                    }
                }

                function handlePreviewChange() {
                    state.settings.fillPreview = previewToggle.checked;
                    if (previewToggle.checked) {
                        state.settings.fillFirstLetter = false;
                        firstLetterToggle.checked = false;
                    }
                    saveSettings(state.settings);
                    updatePreview();
                }

                function handleFirstLetterChange() {
                    state.settings.fillFirstLetter = firstLetterToggle.checked;
                    if (firstLetterToggle.checked) {
                        state.settings.fillPreview = false;
                        previewToggle.checked = false;
                    }
                    saveSettings(state.settings);
                    updatePreview();
                }

                renderText();
                textDisplay.addEventListener("input", handleInput);
                textDisplay.addEventListener("focusin", handleFocus);
                textDisplay.addEventListener("focusout", handleBlur);

                previewToggle.addEventListener("change", handlePreviewChange);
                firstLetterToggle.addEventListener("change", handleFirstLetterChange);
                resetButton.addEventListener("click", requestReset);
                if (koreanToggle) {
                    koreanToggle.addEventListener("change", toggleKoreanVisibility);
                }
                document.addEventListener("keydown", handleKeydown);

                applyKoreanVisibility(koreanText);
                if (typeof fillProgress.koreanVisible === "boolean") {
                    state.koreanVisible = fillProgress.koreanVisible;
                    applyKoreanVisibility(koreanText);
                }
                updateKoreanToggle();
                if (Array.isArray(fillProgress.values)) {
                    blanks.forEach((input, index) => {
                        const value = fillProgress.values[index];
                        if (typeof value === "string") {
                            input.value = value;
                            updateBlankState(input, true);
                        }
                    });
                }
                updateResetButton();
                updateScore();
                if (blanks.length) {
                    const savedBlankIndex = Number.isInteger(fillProgress.currentBlankIndex)
                        ? fillProgress.currentBlankIndex
                        : 0;
                    currentBlankIndex = Math.min(Math.max(savedBlankIndex, 0), blanks.length - 1);
                    if (isModeTransitioning()) {
                        updatePreview();
                        updateKoreanHighlight();
                    } else {
                        focusAndScroll(currentBlankIndex);
                    }
                }
                if (state.koreanVisible) {
                    resetKoreanScroll(koreanWidget);
                }

                cleanup = () => {
                    persistFillProgress();
                    textDisplay.removeEventListener("input", handleInput);
                    textDisplay.removeEventListener("focusin", handleFocus);
                    textDisplay.removeEventListener("focusout", handleBlur);
                    previewToggle.removeEventListener("change", handlePreviewChange);
                    firstLetterToggle.removeEventListener("change", handleFirstLetterChange);
                    if (koreanToggle) {
                        koreanToggle.removeEventListener("change", toggleKoreanVisibility);
                    }
                    resetButton.removeEventListener("click", requestReset);
                    resetDialog.destroy();
                    document.removeEventListener("keydown", handleKeydown);
                };
                persistCurrentMode = persistFillProgress;
            }

            function initializeLineMode() {
                document.body.classList.remove("hide-upcoming", "korean-visible");
                document.body.classList.add("line-mode-active");

                const textDisplay = document.getElementById("text-display");
                const switchContainer = document.getElementById("switchContainer");
                const koreanWidget = document.getElementById("korean-widget");
                const cursor = document.getElementById("cursor");
                const englishText = (state.text.english_content || "").replace(/\*\*/g, "");
                const koreanText = state.text.korean_content || "";
                const linePairs = state.text.line_pairs || [];
                const lineProgress = getTextProgress().line || {};
                let activeIndex = 0;
                let resizeObserver = null;
                let touchStartY = null;
                let touchStartX = null;
                let touchTracking = false;
                let wheelLastEventAt = -Infinity;
                let wheelAccumulatedDelta = 0;
                let wheelGestureMoved = false;
                const wheelGestureGap = 50;
                const wheelThreshold = 10;

                cursor.style.opacity = "0";
                koreanWidget.innerHTML = "";
                switchContainer.innerHTML = "";

                const englishLines = Array.isArray(linePairs) && linePairs.length
                    ? linePairs.map((pair) => (pair.english || "").replace(/\*\*/g, ""))
                    : splitIntoSentences(englishText).sentences;
                const koreanLines = Array.isArray(linePairs) && linePairs.length
                    ? linePairs.map((pair) => pair.korean || "")
                    : getTranslationLines(linePairs, koreanText);
                const maxLineCount = Math.max(englishLines.length, koreanLines.length);
                const lineEntries = Array.from({ length: maxLineCount }, (_, index) => ({
                    english: englishLines[index] || "",
                    korean: koreanLines[index] || "해석 없음",
                }));
                const cards = [];
                const hasTranslation = koreanLines.some((line) => line.trim());
                // Lines revealed during this visit while the translation is hidden.
                const revealedLines = new Set();
                let hideTranslation = hasTranslation && Boolean(state.settings.lineHideTranslation);

                if (hasTranslation) {
                    switchContainer.innerHTML = '<div class="switch-group"><label class="switch"><input type="checkbox" id="toggle-hide-translation"><span class="slider"></span></label><label for="toggle-hide-translation" class="switch-label">해석 가리기</label></div>';
                }
                const hideTranslationToggle = document.getElementById("toggle-hide-translation");

                textDisplay.innerHTML = `
                    <div class="line-camera" id="line-camera">
                        <div class="line-scene" id="line-scene"></div>
                    </div>
                `;

                const camera = document.getElementById("line-camera");
                const scene = document.getElementById("line-scene");

                // A drag (text selection or pointer travel) ends in a click event too; only a real click counts.
                let pointerDownAt = null;

                function isDragRelease(event) {
                    const start = pointerDownAt;
                    pointerDownAt = null;
                    if (window.getSelection()?.toString()) {
                        return true;
                    }
                    return Boolean(start) && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6;
                }

                function renderScene() {
                    scene.innerHTML = "";
                    cards.length = 0;

                    if (!lineEntries.length) {
                        const emptyState = document.createElement("article");
                        emptyState.className = "line-scene-card empty";
                        emptyState.innerHTML = '<p class="line-empty-text"></p>';
                        scene.appendChild(emptyState);
                        return;
                    }

                    lineEntries.forEach((entry, index) => {
                        const card = document.createElement("article");
                        card.className = "line-scene-card";
                        card.dataset.index = String(index);
                        card.innerHTML = `
                            <div class="line-card-order">${String(index + 1).padStart(2, "0")}</div>
                            <div class="line-card-body">
                                <p class="line-card-english">${escapeHtml(entry.english || "")}</p>
                                <div class="line-card-translation">
                                    <p class="line-card-korean">${escapeHtml(entry.korean || "해석 없음")}</p>
                                    <span class="line-card-reveal-hint" aria-hidden="true">${core.icon("eye")}눌러서 해석 보기</span>
                                </div>
                            </div>
                        `;
                        card.addEventListener("pointerdown", (event) => {
                            pointerDownAt = { x: event.clientX, y: event.clientY };
                        });
                        card.addEventListener("click", (event) => {
                            if (isDragRelease(event)) {
                                return;
                            }
                            if (index === activeIndex && revealActiveTranslation()) {
                                return;
                            }
                            setActiveLine(index);
                        });
                        scene.appendChild(card);
                        cards.push(card);
                    });
                }

                function updateCardStates() {
                    cards.forEach((card, index) => {
                        const distance = index - activeIndex;
                        const absolute = Math.abs(distance);
                        card.classList.toggle("active", distance === 0);
                        card.classList.toggle("near", absolute === 1);
                        card.classList.toggle("far", absolute >= 2);
                        card.classList.toggle("before-active", distance < 0);
                        card.classList.toggle("after-active", distance > 0);
                    });
                }

                function syncScenePadding() {
                    const firstCard = cards[0];
                    const lastCard = cards[cards.length - 1];
                    if (!firstCard || !lastCard) {
                        return;
                    }

                    const topPadding = Math.max(24, (camera.clientHeight - firstCard.offsetHeight) / 2);
                    const bottomPadding = Math.max(24, (camera.clientHeight - lastCard.offsetHeight) / 2);
                    scene.style.paddingTop = `${topPadding}px`;
                    scene.style.paddingBottom = `${bottomPadding}px`;
                }

                function updateCamera(animate = true) {
                    const activeCard = cards[activeIndex];
                    if (!activeCard) {
                        scene.style.transform = "translateY(0)";
                        return;
                    }

                    const target = activeCard.offsetTop - ((camera.clientHeight - activeCard.offsetHeight) / 2);
                    scene.style.transition = animate ? "" : "none";
                    scene.style.transform = `translateY(${-Math.max(0, target)}px)`;
                    if (!animate) {
                        void scene.offsetHeight;
                        scene.style.transition = "";
                    }
                }

                function setActiveLine(index, animate = true) {
                    if (!maxLineCount) {
                        return;
                    }
                    const nextIndex = Math.min(Math.max(index, 0), maxLineCount - 1);
                    if (nextIndex === activeIndex) {
                        updateCardStates();
                        updateCamera(animate);
                        return;
                    }
                    activeIndex = nextIndex;
                    updateCardStates();
                    updateCamera(animate);
                    persistLineProgress();
                    checkLineCompletion();
                }

                function persistLineProgress() {
                    saveTextProgress("line", { activeIndex });
                }

                function applyTranslationVisibility() {
                    scene.classList.toggle("hide-translation", hideTranslation);
                    cards.forEach((card, index) => {
                        card.classList.toggle("translation-revealed", revealedLines.has(index));
                    });
                    if (hideTranslationToggle) {
                        hideTranslationToggle.checked = hideTranslation;
                    }
                }

                function setHideTranslation(hidden) {
                    hideTranslation = hasTranslation && hidden;
                    state.settings.lineHideTranslation = hideTranslation;
                    saveSettings(state.settings);
                    revealedLines.clear();
                    applyTranslationVisibility();
                }

                function handleHideTranslationChange() {
                    setHideTranslation(hideTranslationToggle.checked);
                }

                function revealActiveTranslation() {
                    if (!hideTranslation || revealedLines.has(activeIndex)) {
                        return false;
                    }
                    revealedLines.add(activeIndex);
                    applyTranslationVisibility();
                    return true;
                }

                function checkLineCompletion() {
                    if (maxLineCount > 0 && activeIndex >= maxLineCount - 1) {
                        showModeCompletionNotice("line");
                    }
                }

                function handleKeydown(event) {
                    if (handleCommonStudyShortcut(event)) {
                        return;
                    }
                    if (isAltShortcut(event) && event.code === "KeyE") {
                        event.preventDefault();
                        navigateTo("backLink");
                        return;
                    }
                    if (isAltShortcut(event) && event.code === "KeyK" && hasTranslation) {
                        event.preventDefault();
                        setHideTranslation(!hideTranslation);
                        return;
                    }
                    // Space/Enter: reveal the hidden translation first, then move to the next line.
                    if ((event.key === " " || event.key === "Enter") && !event.shiftKey
                        && !event.ctrlKey && !event.metaKey && !event.altKey) {
                        event.preventDefault();
                        if (!revealActiveTranslation()) {
                            setActiveLine(activeIndex + 1);
                        }
                        return;
                    }

                    if (event.ctrlKey) {
                        if (event.key === "ArrowLeft" && getLinkHref("previousTextLink")) {
                            event.preventDefault();
                            navigateTo("previousTextLink");
                            return;
                        }
                        if (event.key === "ArrowRight" && getLinkHref("nextTextLink")) {
                            event.preventDefault();
                            navigateTo("nextTextLink");
                            return;
                        }
                    }

                    if (event.key === "ArrowDown") {
                        event.preventDefault();
                        setActiveLine(activeIndex + 1);
                        return;
                    }
                    if (event.key === "ArrowUp") {
                        event.preventDefault();
                        setActiveLine(activeIndex - 1);
                        return;
                    }
                    if (event.key === "Home") {
                        event.preventDefault();
                        setActiveLine(0);
                        return;
                    }
                    if (event.key === "End") {
                        event.preventDefault();
                        setActiveLine(maxLineCount - 1);
                    }
                }

                handleModeThemeChange = () => {
                    requestAnimationFrame(() => {
                        syncScenePadding();
                        updateCamera(false);
                    });
                };

                function handleTouchStart(event) {
                    if (!event.touches || event.touches.length !== 1) {
                        touchTracking = false;
                        return;
                    }

                    touchTracking = true;
                    touchStartY = event.touches[0].clientY;
                    touchStartX = event.touches[0].clientX;
                }

                function handleTouchMove(event) {
                    if (!touchTracking || !event.touches || event.touches.length !== 1) {
                        return;
                    }

                    const deltaY = event.touches[0].clientY - touchStartY;
                    const deltaX = event.touches[0].clientX - touchStartX;

                    if (Math.abs(deltaY) > Math.abs(deltaX) && Math.abs(deltaY) > 18) {
                        event.preventDefault();
                    }
                }

                function handleTouchCancel() {
                    touchTracking = false;
                    touchStartY = null;
                    touchStartX = null;
                }

                function handleTouchEnd(event) {
                    if (!touchTracking) {
                        return;
                    }

                    const touch = event.changedTouches && event.changedTouches[0];
                    touchTracking = false;
                    if (!touch) {
                        return;
                    }

                    const deltaY = touch.clientY - touchStartY;
                    const deltaX = touch.clientX - touchStartX;
                    touchStartY = null;
                    touchStartX = null;

                    if (Math.abs(deltaY) < 44 || Math.abs(deltaY) <= Math.abs(deltaX)) {
                        return;
                    }

                    if (deltaY < 0) {
                        setActiveLine(activeIndex + 1);
                    } else {
                        setActiveLine(activeIndex - 1);
                    }
                }

                function handleWheel(event) {
                    // Trackpad pinch gestures should retain the browser's zoom behavior.
                    if (maxLineCount <= 1 || event.ctrlKey || event.metaKey
                        || shortcutsDialog.open || studyMore.open || themePicker.isOpen() || noticeBoard.isOpen()) {
                        return;
                    }

                    const unit = event.deltaMode === 1 ? 16
                        : event.deltaMode === 2 ? Math.max(1, textDisplay.clientHeight) : 1;
                    const verticalDelta = event.deltaY * unit;
                    const horizontalDelta = event.deltaX * unit;
                    if (!verticalDelta && !horizontalDelta) {
                        return;
                    }

                    const now = performance.now();
                    if (now - wheelLastEventAt >= wheelGestureGap) {
                        wheelAccumulatedDelta = 0;
                        wheelGestureMoved = false;
                    }
                    // Even sub-pixel / sideways momentum keeps the same gesture alive.
                    // Release only after the event stream stops, not after an animation timer.
                    wheelLastEventAt = now;
                    if (Math.abs(verticalDelta) <= Math.abs(horizontalDelta)) {
                        return;
                    }
                    event.preventDefault();
                    if (wheelGestureMoved) {
                        return;
                    }

                    if (Math.sign(verticalDelta) !== Math.sign(wheelAccumulatedDelta)) {
                        wheelAccumulatedDelta = 0;
                    }
                    wheelAccumulatedDelta += verticalDelta;
                    if (Math.abs(wheelAccumulatedDelta) < wheelThreshold) {
                        return;
                    }

                    const direction = wheelAccumulatedDelta > 0 ? 1 : -1;
                    const nextIndex = Math.min(Math.max(activeIndex + direction, 0), maxLineCount - 1);
                    wheelGestureMoved = true;
                    // A new gesture dismisses the notice and navigates in the same event.
                    // Momentum from the gesture that completed the text leaves it visible.
                    hideCompletionPopup();
                    if (nextIndex !== activeIndex) {
                        setActiveLine(nextIndex);
                    }
                }

                renderScene();
                if (Number.isInteger(lineProgress.activeIndex)) {
                    activeIndex = Math.min(Math.max(lineProgress.activeIndex, 0), Math.max(0, maxLineCount - 1));
                }
                updateCardStates();
                applyTranslationVisibility();
                if (hideTranslationToggle) {
                    hideTranslationToggle.addEventListener("change", handleHideTranslationChange);
                }
                syncScenePadding();
                updateCamera(false);
                // PJAX leaves the pointer over the clicked tab/link until it moves.
                // Handle wheel input across the line-reading page, including the notice.
                document.addEventListener("wheel", handleWheel, { passive: false });
                textDisplay.addEventListener("touchstart", handleTouchStart, { passive: true });
                textDisplay.addEventListener("touchmove", handleTouchMove, { passive: false });
                textDisplay.addEventListener("touchend", handleTouchEnd, { passive: true });
                textDisplay.addEventListener("touchcancel", handleTouchCancel, { passive: true });

                if ("ResizeObserver" in window) {
                    resizeObserver = new ResizeObserver(() => {
                        syncScenePadding();
                        updateCamera(false);
                    });
                    resizeObserver.observe(camera);
                    resizeObserver.observe(scene);
                    cards.forEach((card) => resizeObserver.observe(card));
                }

                document.addEventListener("keydown", handleKeydown);

                cleanup = () => {
                    persistLineProgress();
                    if (hideTranslationToggle) {
                        hideTranslationToggle.removeEventListener("change", handleHideTranslationChange);
                    }
                    if (resizeObserver) {
                        resizeObserver.disconnect();
                    }
                    handleModeThemeChange = () => {};
                    document.removeEventListener("wheel", handleWheel);
                    textDisplay.removeEventListener("touchstart", handleTouchStart);
                    textDisplay.removeEventListener("touchmove", handleTouchMove);
                    textDisplay.removeEventListener("touchend", handleTouchEnd);
                    textDisplay.removeEventListener("touchcancel", handleTouchCancel);
                    document.removeEventListener("keydown", handleKeydown);
                };
                persistCurrentMode = persistLineProgress;
            }

            function initializeStudyPage() {
                applyTheme(state.settings);
                document.body.classList.toggle("line-mode-active", state.mode === "line");

                if (state.mode === "notes") {
                    initializeNotesMode();
                } else if (state.mode === "fill") {
                    initializeFillMode();
                } else if (state.mode === "line") {
                    initializeLineMode();
                } else {
                    initializePracticeMode();
                }
            }

            initializeStudyPage();
            syncModeIndicator();

            function persistCarriedView() {
                saveCarriedStudyView({
                    koreanVisible: Boolean(state.koreanVisible),
                    fullscreen: studyFullscreenActive,
                });
            }

            function handlePageHide() {
                persistCurrentMode();
                persistCarriedView();
            }

            window.addEventListener("pagehide", handlePageHide);

            return () => {
                persistCarriedView();
                persistCurrentMode();
                cleanup();
                if (modeIndicatorObserver) {
                    modeIndicatorObserver.disconnect();
                }
                hideCompletionPopup();
                studyShortcutsButton.removeEventListener("click", openShortcuts);
                studyThemeButton.removeEventListener("click", openThemePicker);
                themePicker.destroy();
                noticeBoard.destroy();
                shortcutsClose.removeEventListener("click", closeShortcuts);
                shortcutsDialog.removeEventListener("click", handleShortcutsBackdrop);
                shortcutsDialog.removeEventListener("close", restoreMenuFocus);
                document.removeEventListener("click", handleMenuOutsideClick);
                document.removeEventListener("keydown", handleMenuKeydown, true);
                completionCelebrationToggle.removeEventListener("change", handleCompletionCelebrationChange);
                shortcutsDialog.close();
                if (fullscreenToggle) {
                    fullscreenToggle.removeEventListener("click", handleFullscreenToggle);
                }
                if (headerSizeObserver) {
                    headerSizeObserver.disconnect();
                }
                window.removeEventListener("pagehide", handlePageHide);
                document.body.classList.remove("hide-upcoming", "korean-visible", "line-mode-active", "study-fullscreen-active");
            };
        },
    };
}());
