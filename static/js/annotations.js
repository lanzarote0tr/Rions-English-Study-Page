(function () {
    const storageKey = "englishStudyAnnotations";
    const annotationTypes = new Set(["underline", "highlight", "box"]);
    const noteTypes = new Set(["underline", "box"]);

    function readStore() {
        try {
            const saved = JSON.parse(localStorage.getItem(storageKey) || "{}");
            return saved && typeof saved === "object" ? saved : {};
        } catch (error) {
            return {};
        }
    }

    const textSignature = window.EnglishStudy.text.signature;

    function normalizeAnnotations(items, textLength) {
        if (!Array.isArray(items)) {
            return [];
        }
        return items.flatMap((item) => {
            const start = Number(item && item.start);
            const end = Number(item && item.end);
            const type = item && item.type;
            if (!Number.isInteger(start) || !Number.isInteger(end)
                || start < 0 || end <= start || end > textLength
                || !annotationTypes.has(type)) {
                return [];
            }
            return [{
                id: String(item.id || `${type}-${start}-${end}`),
                start,
                end,
                type,
                note: noteTypes.has(type) ? String(item.note || "").slice(0, 160) : "",
            }];
        });
    }

    function loadAnnotations(textPath, text) {
        const entry = readStore()[textPath];
        if (!entry || entry.signature !== textSignature(text)) {
            return [];
        }
        return normalizeAnnotations(entry.items, text.length);
    }

    function saveAnnotations(textPath, text, annotations) {
        const store = readStore();
        if (annotations.length) {
            store[textPath] = {
                signature: textSignature(text),
                items: annotations,
            };
        } else {
            delete store[textPath];
        }
        localStorage.setItem(storageKey, JSON.stringify(store));
    }

    function createAnnotationId(type) {
        if (window.crypto && typeof window.crypto.randomUUID === "function") {
            return window.crypto.randomUUID();
        }
        return `${type}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    }

    const toolIcons = {
        underline: "underline",
        highlight: "highlighter",
        box: "box",
        remove: "eraser",
        clear: "trash",
    };

    function toolButton(action, label, shortcut, pressable) {
        return `<button type="button" class="annotation-tool" data-annotation-action="${action}" aria-label="${label}" aria-keyshortcuts="${shortcut}" title="${label} (${shortcut})"${pressable ? ' aria-pressed="false"' : ""} disabled>`
            + `${window.EnglishStudy.icon(toolIcons[action])}<span class="annotation-tool-label">${label}</span></button>`;
    }

    function overlaps(annotation, range) {
        return annotation.start < range.end && annotation.end > range.start;
    }

    // Marks and sentence backgrounds hug the words, not the surrounding spaces.
    function trimWhitespace(text, start, end) {
        while (start < end && /\s/.test(text[start])) {
            start += 1;
        }
        while (end > start && /\s/.test(text[end - 1])) {
            end -= 1;
        }
        return { start, end };
    }

    const motion = window.EnglishStudy.motion;

    function createController(options) {
        const {
            textDisplay,
            switchContainer,
            textPath,
            text,
            sentences = [],
            lineBreaks = [],
            onSentenceChange,
        } = options;
        let annotations = loadAnnotations(textPath, text);
        let selectedRange = null;
        let editingAnnotationId = null;
        let notePositionFrame = null;
        let pendingRender = null;
        let noteResizeObserver = null;
        let activeSentence = -1;
        const sentenceRanges = sentences.map(({ start, end }) => trimWhitespace(text, Math.max(0, start), Math.min(text.length, end)));

        switchContainer.innerHTML = `
            <div class="annotation-toolbar" role="toolbar" aria-label="필기 도구">
                <div class="annotation-tool-group">
                    ${toolButton("underline", "밑줄", "U", true)}
                    ${toolButton("highlight", "하이라이트", "H", true)}
                    ${toolButton("box", "네모", "S", true)}
                </div>
                <div class="annotation-tool-group">
                    ${toolButton("remove", "선택 지우기", "D", false)}
                    ${toolButton("clear", "전체 지우기", "Alt+D", false)}
                </div>
            </div>
            <dialog class="dialog" id="annotationNoteDialog" aria-labelledby="annotationNoteTitle">
                <div class="dialog-header">
                    <h2 id="annotationNoteTitle">작은 메모</h2>
                </div>
                <form class="dialog-body" id="annotationNoteForm">
                    <p>밑줄이나 네모 친 부분 아래에 같은 색으로 표시됩니다.</p>
                    <input type="text" class="field" id="annotationNoteInput" maxlength="160" autocomplete="off" aria-label="필기 메모">
                    <div class="dialog-actions">
                        <button type="button" class="btn" id="annotationNoteDelete">메모 삭제</button>
                        <button type="button" class="btn" id="annotationNoteClose">닫기</button>
                        <button type="submit" class="btn btn-primary">저장</button>
                    </div>
                </form>
            </dialog>
        `;

        const toolbar = switchContainer.querySelector(".annotation-toolbar");
        const toolButtons = [...toolbar.querySelectorAll("[data-annotation-action]")];
        const noteDialog = switchContainer.querySelector("#annotationNoteDialog");
        const noteForm = switchContainer.querySelector("#annotationNoteForm");
        const noteInput = switchContainer.querySelector("#annotationNoteInput");
        const noteDelete = switchContainer.querySelector("#annotationNoteDelete");
        const noteClose = switchContainer.querySelector("#annotationNoteClose");
        const clearDialog = window.EnglishStudy.dialog.confirm({
            container: switchContainer,
            title: "전체 필기 지우기",
            description: "이 글의 밑줄, 하이라이트, 네모와 메모를 모두 삭제합니다. 삭제한 필기는 되돌릴 수 없습니다.",
            confirmLabel: "전체 지우기",
            onConfirm: clearAllAnnotations,
        });

        function persistAnnotations() {
            try {
                saveAnnotations(textPath, text, annotations);
                return true;
            } catch (error) {
                return false;
            }
        }

        // Browsers paint text selection across the full line box, but an inline
        // background only covers the font's content area. Pad the sentence
        // background by the difference so both boxes share the same height.
        function updateSentenceMetrics() {
            const probe = document.createElement("span");
            probe.textContent = "x";
            textDisplay.appendChild(probe);
            const contentHeight = probe.getBoundingClientRect().height;
            probe.remove();
            const lineHeight = Number.parseFloat(getComputedStyle(textDisplay).lineHeight);
            if (!Number.isFinite(lineHeight) || !contentHeight) {
                return;
            }
            const pad = Math.max(0, (lineHeight - contentHeight) / 2);
            textDisplay.style.setProperty("--sentence-pad", `${pad}px`);
        }

        function positionNotes() {
            notePositionFrame = null;
            updateSentenceMetrics();
            const displayRect = textDisplay.getBoundingClientRect();
            const segments = [...textDisplay.querySelectorAll(".annotation-segment")];
            textDisplay.querySelectorAll(".annotation-notes").forEach((group) => {
                const end = Number(group.dataset.annotationEnd);
                const anchor = segments.find((segment) => Number(segment.dataset.annotationEnd) === end);
                if (!anchor) {
                    return;
                }
                const rects = anchor.getClientRects();
                const anchorRect = rects.length ? rects[rects.length - 1] : anchor.getBoundingClientRect();
                const naturalLeft = anchorRect.left - displayRect.left + textDisplay.scrollLeft;
                const maximumLeft = Math.max(8, textDisplay.clientWidth - group.offsetWidth - 8);
                const left = Math.min(Math.max(naturalLeft, 8), maximumLeft);
                const top = anchorRect.bottom - displayRect.top + textDisplay.scrollTop;
                group.style.left = `${left}px`;
                group.style.top = `${top}px`;
            });
        }

        function scheduleNotePosition() {
            if (notePositionFrame !== null) {
                return;
            }
            notePositionFrame = window.requestAnimationFrame(positionNotes);
        }


        function renderText(enteringIds = new Set(), enteringNoteIds = new Set()) {
            if (pendingRender !== null) {
                window.clearTimeout(pendingRender);
                pendingRender = null;
            }
            textDisplay.textContent = "";
            if (!text) {
                return;
            }

            const boundaries = new Set([0, text.length]);
            annotations.forEach((annotation) => {
                boundaries.add(annotation.start);
                boundaries.add(annotation.end);
            });
            sentenceRanges.forEach((range) => {
                boundaries.add(range.start);
                boundaries.add(range.end);
            });
            lineBreaks.forEach((lineBreak) => boundaries.add(lineBreak));
            const sortedBoundaries = [...boundaries].sort((left, right) => left - right);
            const fragment = document.createDocumentFragment();

            for (let index = 0; index < sortedBoundaries.length - 1; index += 1) {
                const start = sortedBoundaries[index];
                const end = sortedBoundaries[index + 1];
                if (end <= start) {
                    continue;
                }
                const active = annotations.filter((annotation) => annotation.start < end && annotation.end > start);
                const segment = document.createElement("span");
                segment.className = "annotation-segment";
                segment.dataset.annotationStart = String(start);
                segment.dataset.annotationEnd = String(end);
                segment.textContent = text.slice(start, end);
                const sentenceIndex = sentenceRanges.findIndex((range) => start >= range.start && end <= range.end);
                if (sentenceIndex >= 0) {
                    segment.dataset.sentence = String(sentenceIndex);
                    segment.classList.toggle("annotation-sentence-active", sentenceIndex === activeSentence);
                }
                active.forEach((annotation) => {
                    segment.classList.add(`annotation-${annotation.type}`);
                    if (annotation.start === start) {
                        segment.classList.add(`annotation-${annotation.type}-start`);
                    }
                    if (annotation.end === end) {
                        segment.classList.add(`annotation-${annotation.type}-end`);
                    }
                    if (enteringIds.has(annotation.id)) {
                        segment.classList.add(`annotation-enter-${annotation.type}`);
                    }
                });
                const editable = active.filter((annotation) => noteTypes.has(annotation.type));
                if (editable.length) {
                    segment.dataset.annotationNoteIds = editable.map((annotation) => annotation.id).join(",");
                    segment.title = "클릭해서 작은 메모 작성";
                }
                fragment.appendChild(segment);
                lineBreaks.forEach((lineBreak) => {
                    if (lineBreak === end) {
                        fragment.appendChild(document.createElement("br"));
                    }
                });
            }
            textDisplay.appendChild(fragment);

            const noteGroups = new Map();
            annotations.filter((annotation) => annotation.note).forEach((annotation) => {
                const group = noteGroups.get(annotation.end) || [];
                group.push(annotation);
                noteGroups.set(annotation.end, group);
            });
            noteGroups.forEach((groupAnnotations, end) => {
                const group = document.createElement("span");
                group.className = "annotation-notes";
                group.dataset.annotationEnd = String(end);
                groupAnnotations.forEach((annotation) => {
                    const note = document.createElement("small");
                    note.className = `annotation-note annotation-note-${annotation.type}`;
                    if (enteringNoteIds.has(annotation.id)) {
                        note.classList.add("annotation-note-enter");
                    }
                    note.dataset.annotationNoteId = annotation.id;
                    note.textContent = annotation.note;
                    note.title = "클릭해서 메모 수정";
                    group.appendChild(note);
                });
                textDisplay.appendChild(group);
            });
            scheduleNotePosition();
            if (selectedRange) {
                restoreSelection(selectedRange);
            }
            updateToolbarState();
        }

        // Data is already saved; only the re-render waits so leave animations can play.
        // Leave animations in study.css run for --motion-ui.
        function renderAfterLeave() {
            if (pendingRender !== null) {
                window.clearTimeout(pendingRender);
                pendingRender = null;
            }
            const leaveDuration = motion.duration("--motion-ui");
            if (!leaveDuration) {
                renderText();
                return;
            }
            pendingRender = window.setTimeout(() => renderText(), leaveDuration);
        }

        function removeAnnotations(removed) {
            if (!removed.length) {
                return;
            }
            const removedIds = new Set(removed.map((annotation) => annotation.id));
            annotations = annotations.filter((annotation) => !removedIds.has(annotation.id));
            persistAnnotations();
            textDisplay.querySelectorAll(".annotation-segment").forEach((segment) => {
                const range = {
                    start: Number(segment.dataset.annotationStart),
                    end: Number(segment.dataset.annotationEnd),
                };
                removed.forEach((annotation) => {
                    if (overlaps(annotation, range)) {
                        segment.classList.add(`annotation-leave-${annotation.type}`);
                    }
                });
            });
            textDisplay.querySelectorAll(".annotation-note").forEach((note) => {
                if (removedIds.has(note.dataset.annotationNoteId)) {
                    note.classList.add("annotation-note-leave");
                }
            });
            updateToolbarState();
            renderAfterLeave();
        }

        function updateToolbarState() {
            const touched = selectedRange ? annotations.filter((annotation) => overlaps(annotation, selectedRange)) : [];
            toolButtons.forEach((button) => {
                const action = button.dataset.annotationAction;
                if (annotationTypes.has(action)) {
                    button.disabled = !selectedRange;
                    button.setAttribute("aria-pressed", String(touched.some((annotation) => annotation.type === action)));
                } else if (action === "remove") {
                    button.disabled = !touched.length;
                } else if (action === "clear") {
                    button.disabled = !annotations.length;
                }
            });
        }

        // Note groups follow every segment in the DOM, so an offset past the segments is the text end.
        // A line break <br> sits between segments; the boundary is the next segment's start.
        function boundaryFromDisplay(offset) {
            for (let child = textDisplay.childNodes[offset]; child; child = child.nextSibling) {
                if (child instanceof HTMLElement && child.classList.contains("annotation-segment")) {
                    return Number(child.dataset.annotationStart);
                }
                if (!(child instanceof HTMLBRElement)) {
                    break;
                }
            }
            return text.length;
        }

        function selectionOffset(node, offset) {
            if (node === textDisplay) {
                return boundaryFromDisplay(offset);
            }
            const element = node instanceof Element ? node : node.parentElement;
            if (element && element.closest(".annotation-notes")) {
                return text.length;
            }
            const segment = element && element.closest(".annotation-segment");
            if (!segment || !textDisplay.contains(segment)) {
                return null;
            }
            const start = Number(segment.dataset.annotationStart);
            const end = Number(segment.dataset.annotationEnd);
            if (node.nodeType === Node.TEXT_NODE) {
                return Math.min(start + offset, end);
            }
            return offset <= 0 ? start : end;
        }

        function readSelectionRange() {
            const selection = window.getSelection();
            if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
                return null;
            }
            const range = selection.getRangeAt(0);
            const start = selectionOffset(range.startContainer, range.startOffset);
            const end = selectionOffset(range.endContainer, range.endOffset);
            if (start === null || end === null) {
                return null;
            }
            const trimmed = trimWhitespace(text, Math.max(0, Math.min(start, end)), Math.min(text.length, Math.max(start, end)));
            return trimmed.start < trimmed.end ? trimmed : null;
        }

        // Re-rendering replaces the segments and drops the live selection; put the captured range back.
        function restoreSelection({ start, end }) {
            const segments = [...textDisplay.querySelectorAll(".annotation-segment")];
            const startSegment = segments.find((segment) => Number(segment.dataset.annotationEnd) > start);
            const endSegment = segments.findLast((segment) => Number(segment.dataset.annotationStart) < end);
            if (!startSegment || !endSegment) {
                return;
            }
            window.getSelection().setBaseAndExtent(
                startSegment.firstChild,
                start - Number(startSegment.dataset.annotationStart),
                endSegment.firstChild,
                end - Number(endSegment.dataset.annotationStart),
            );
        }

        function captureSelection() {
            selectedRange = readSelectionRange();
            updateToolbarState();
        }

        function clearSelection() {
            selectedRange = null;
            const selection = window.getSelection();
            if (selection) {
                selection.removeAllRanges();
            }
            updateToolbarState();
        }

        function findAnnotation(annotationId) {
            return annotations.find((annotation) => annotation.id === annotationId) || null;
        }

        function openNoteEditor(annotationId) {
            const annotation = findAnnotation(annotationId);
            if (!annotation || !noteTypes.has(annotation.type)) {
                return;
            }
            editingAnnotationId = annotation.id;
            noteInput.value = annotation.note;
            noteDelete.disabled = !annotation.note;
            if (!noteDialog.open) {
                noteDialog.showModal();
            }
            window.requestAnimationFrame(() => {
                noteInput.focus();
                noteInput.select();
            });
        }

        function closeNoteEditor() {
            editingAnnotationId = null;
            if (noteDialog.open) {
                noteDialog.close();
            }
        }

        function hasOpenDialog() {
            return noteDialog.open || clearDialog.isOpen();
        }

        // Applying a tool where the same tool is already used toggles it off.
        function applyAnnotation(type) {
            if (!selectedRange) {
                return;
            }
            const sameType = annotations.filter((annotation) => annotation.type === type && overlaps(annotation, selectedRange));
            if (sameType.length) {
                removeAnnotations(sameType);
                clearSelection();
                return;
            }
            const annotation = {
                id: createAnnotationId(type),
                start: selectedRange.start,
                end: selectedRange.end,
                type,
                note: "",
            };
            annotations.push(annotation);
            annotations.sort((left, right) => left.start - right.start || left.end - right.end);
            persistAnnotations();
            clearSelection();
            renderText(new Set([annotation.id]));
        }

        function removeSelectedAnnotations() {
            if (!selectedRange) {
                return;
            }
            const touched = annotations.filter((annotation) => overlaps(annotation, selectedRange));
            if (!touched.length) {
                return;
            }
            removeAnnotations(touched);
            clearSelection();
        }

        function requestClearAllAnnotations() {
            if (!annotations.length) {
                return;
            }
            clearSelection();
            clearDialog.open();
        }

        function clearAllAnnotations() {
            removeAnnotations([...annotations]);
        }

        function handleToolbarPointerDown(event) {
            if (event.target.closest("[data-annotation-action]")) {
                event.preventDefault();
            }
        }

        function handleToolbarClick(event) {
            const button = event.target.closest("[data-annotation-action]");
            if (!button) {
                return;
            }
            const action = button.dataset.annotationAction;
            if (annotationTypes.has(action)) {
                applyAnnotation(action);
            } else if (action === "remove") {
                removeSelectedAnnotations();
            } else if (action === "clear") {
                requestClearAllAnnotations();
            }
        }


        function applyActiveSentence() {
            textDisplay.querySelectorAll(".annotation-segment[data-sentence]").forEach((segment) => {
                segment.classList.toggle("annotation-sentence-active", Number(segment.dataset.sentence) === activeSentence);
            });
        }

        function setActiveSentence(index) {
            if (index === activeSentence) {
                return;
            }
            activeSentence = index;
            applyActiveSentence();
            if (typeof onSentenceChange === "function") {
                onSentenceChange(index);
            }
        }

        function handleTextClick(event) {
            const note = event.target.closest("[data-annotation-note-id]");
            if (note) {
                openNoteEditor(note.dataset.annotationNoteId);
                return;
            }
            if (window.getSelection()?.toString()) {
                return;
            }
            const clickedSegment = event.target.closest(".annotation-segment[data-sentence]");
            if (clickedSegment) {
                setActiveSentence(Number(clickedSegment.dataset.sentence));
            }
            const segment = event.target.closest("[data-annotation-note-ids]");
            if (!segment) {
                return;
            }
            const annotationId = segment.dataset.annotationNoteIds.split(",").at(-1);
            openNoteEditor(annotationId);
        }

        function handleNoteSubmit(event) {
            event.preventDefault();
            const annotation = findAnnotation(editingAnnotationId);
            if (!annotation) {
                closeNoteEditor();
                return;
            }
            const hadNote = Boolean(annotation.note);
            annotation.note = noteInput.value.trim().slice(0, 160);
            persistAnnotations();
            closeNoteEditor();
            if (!annotation.note && hadNote) {
                fadeOutNote(annotation.id);
                return;
            }
            renderText(new Set(), hadNote ? new Set() : new Set([annotation.id]));
        }

        function fadeOutNote(annotationId) {
            const note = textDisplay.querySelector(`[data-annotation-note-id="${CSS.escape(annotationId)}"]`);
            if (note) {
                note.classList.add("annotation-note-leave");
            }
            renderAfterLeave();
        }

        function handleNoteDelete() {
            const annotation = findAnnotation(editingAnnotationId);
            if (!annotation) {
                closeNoteEditor();
                return;
            }
            annotation.note = "";
            persistAnnotations();
            closeNoteEditor();
            fadeOutNote(annotation.id);
        }

        renderText();
        document.addEventListener("selectionchange", captureSelection);
        toolbar.addEventListener("pointerdown", handleToolbarPointerDown);
        toolbar.addEventListener("click", handleToolbarClick);
        textDisplay.addEventListener("click", handleTextClick);
        noteForm.addEventListener("submit", handleNoteSubmit);
        noteDelete.addEventListener("click", handleNoteDelete);
        noteClose.addEventListener("click", closeNoteEditor);
        window.addEventListener("resize", scheduleNotePosition);
        if ("ResizeObserver" in window) {
            noteResizeObserver = new ResizeObserver(scheduleNotePosition);
            noteResizeObserver.observe(textDisplay);
        }

        return {
            noteDialog,
            applyAnnotation,
            hasOpenDialog,
            removeSelectedAnnotations,
            requestClearAllAnnotations,
            destroy() {
                document.removeEventListener("selectionchange", captureSelection);
                toolbar.removeEventListener("pointerdown", handleToolbarPointerDown);
                toolbar.removeEventListener("click", handleToolbarClick);
                textDisplay.removeEventListener("click", handleTextClick);
                noteForm.removeEventListener("submit", handleNoteSubmit);
                noteDelete.removeEventListener("click", handleNoteDelete);
                noteClose.removeEventListener("click", closeNoteEditor);
                window.removeEventListener("resize", scheduleNotePosition);
                if (noteResizeObserver) {
                    noteResizeObserver.disconnect();
                }
                if (notePositionFrame !== null) {
                    window.cancelAnimationFrame(notePositionFrame);
                }
                if (pendingRender !== null) {
                    window.clearTimeout(pendingRender);
                }
                closeNoteEditor();
                clearDialog.destroy();
                textDisplay.style.removeProperty("--sentence-pad");
            },
        };
    }

    window.EnglishStudyAnnotations = {
        createController,
    };
}());
