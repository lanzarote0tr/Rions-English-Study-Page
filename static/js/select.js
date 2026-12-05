(function () {
    const core = window.EnglishStudy;
    const localTextPrefix = core.local.prefix;
    const loadSettings = core.settings.load;
    const loadLocalLibrary = core.local.loadLibrary;
    const saveLocalLibrary = core.local.saveLibrary;
    const normalizePath = core.path.normalize;
    const joinPath = core.path.join;
    const encodePath = core.path.encode;
    const sanitizeSegment = core.path.sanitizeSegment;
    const normalizeTextTitle = core.path.normalizeTextTitle;
    const escapeHtml = core.html.escape;
    const applyTheme = core.theme.apply;
    const hasLocalNameConflict = core.local.hasNameConflict;
    const removeLocalFolder = core.local.removeFolder;

    // Idempotent so navigation can render into the incoming page before its crossfade.
    function renderLocalItems(root, currentPath) {
        const list = root.querySelector(".file-list ul");
        if (!list) {
            return;
        }
        list.querySelectorAll(".local-item").forEach((item) => item.remove());

        const library = loadLocalLibrary();
        const parent = normalizePath(currentPath);
        const localFolders = Object.values(library.folders)
            .filter((folder) => folder.parent_path === parent)
            .sort((a, b) => a.name.localeCompare(b.name));
        const localTexts = Object.values(library.texts)
            .filter((text) => text.parent_path === parent)
            .sort((a, b) => a.name.localeCompare(b.name));

        if (localFolders.length || localTexts.length) {
            const emptyItem = list.querySelector(".empty-folder-item");
            if (emptyItem) {
                emptyItem.remove();
            }
        }

        const row = (type, href, name, path) => `
            <li class="local-item">
                <div class="list-row">
                    <a class="item-link${type === "text" ? " study-button" : ""}" href="${href}">
                        <span class="item-icon">${core.icon(type === "text" ? "book-open" : "folder")}</span>
                        <span class="item-name">${escapeHtml(name)}</span>
                        <span class="item-chevron">${core.icon("chevron-right")}</span>
                    </a>
                    <button type="button" class="delete-local-button" data-local-delete="${type}" data-local-path="${escapeHtml(path)}" aria-label="${escapeHtml(name)} 삭제">${core.icon("trash")}삭제</button>
                </div>
            </li>
        `;
        const folderHtml = localFolders
            .map((folder) => row("folder", `/select/${encodePath(folder.path)}`, folder.name, folder.path))
            .join("");
        const textHtml = localTexts
            .map((text) => row("text", `/study/${localTextPrefix}${encodePath(text.path)}`, text.name, text.path))
            .join("");

        list.insertAdjacentHTML("beforeend", `${folderHtml}${textHtml}`);
    }

    window.EnglishStudyPages = window.EnglishStudyPages || {};
    window.EnglishStudyPages.select = {
        renderLocalItems,
        init() {
            if (document.body.dataset.page !== "select") {
                return () => {};
            }

            const settings = loadSettings();
            const pageRoot = document.getElementById("page-root");
            const themeButton = document.getElementById("themeButton");
            const themePicker = themeButton && pageRoot
                ? core.theme.createPicker({
                    container: pageRoot,
                    settings,
                    onClose: () => themeButton.focus({ preventScroll: true }),
                })
                : null;
            const profilePic = document.getElementById("profilePic");
            const profileInfo = document.getElementById("profileInfo");
            const createFolderForm = document.getElementById("createFolderForm");
            const createTextForm = document.getElementById("createTextForm");
            const createStatus = document.getElementById("createStatus");
            const uploadDialog = document.getElementById("uploadDialog");
            const uploadToggle = document.getElementById("openUpload");
            const closeUpload = document.getElementById("closeUpload");
            const openFormatGuide = document.getElementById("openFormatGuide");
            const closeFormatGuide = document.getElementById("closeFormatGuide");
            const formatGuideModal = document.getElementById("formatGuideModal");
            const copyFormatPrompt = document.getElementById("copyFormatPrompt");
            const aiFormatPrompt = document.getElementById("aiFormatPrompt");
            const formatCopyStatus = document.getElementById("formatCopyStatus");
            const currentPath = normalizePath(pageRoot ? pageRoot.dataset.currentPath || "" : "");

            applyTheme(settings);
            renderLocalItems(document, currentPath);
            const breadcrumbs = pageRoot ? pageRoot.querySelector(".breadcrumbs") : null;
            // Long paths keep the current folder in view, also after the row narrows (unread dot shown, window resized).
            const breadcrumbsObserver = breadcrumbs
                ? new ResizeObserver(() => { breadcrumbs.scrollLeft = breadcrumbs.scrollWidth; })
                : null;
            if (breadcrumbsObserver) {
                breadcrumbsObserver.observe(breadcrumbs);
            }
            const noticeBoard = pageRoot ? core.notices.setup(pageRoot) : null;
            let pendingDelete = null;
            let copyStatusTimer = null;
            const deleteDialogs = pageRoot ? {
                folder: core.dialog.confirm({
                    container: pageRoot,
                    title: "개인 폴더 삭제",
                    description: "이 개인 폴더와 안의 개인 텍스트를 삭제합니다. 삭제한 내용은 되돌릴 수 없습니다.",
                    confirmLabel: "삭제",
                    onConfirm: confirmDeleteLocalItem,
                }),
                text: core.dialog.confirm({
                    container: pageRoot,
                    title: "개인 텍스트 삭제",
                    description: "이 개인 텍스트를 삭제합니다. 삭제한 내용은 되돌릴 수 없습니다.",
                    confirmLabel: "삭제",
                    onConfirm: confirmDeleteLocalItem,
                }),
            } : null;

            function setProfileOpen(open) {
                profileInfo.classList.toggle("show", open);
                profilePic.setAttribute("aria-expanded", String(open));
            }

            function toggleProfile(event) {
                event.stopPropagation();
                setProfileOpen(!profileInfo.classList.contains("show"));
            }

            function closeProfile(event) {
                if (!profileInfo.contains(event.target) && !profilePic.contains(event.target)) {
                    setProfileOpen(false);
                }
            }

            function handleProfileKeydown(event) {
                if (event.key === "Escape" && profileInfo.classList.contains("show")) {
                    setProfileOpen(false);
                    profilePic.focus();
                }
            }

            function openThemePicker() {
                themePicker.open();
            }

            function setCreateStatus(message, tone = "") {
                if (!createStatus) {
                    return;
                }
                // Empty first so the reveal animation replays for each new message.
                createStatus.textContent = "";
                void createStatus.offsetWidth;
                createStatus.textContent = message;
                createStatus.dataset.tone = tone;
            }

            function refreshCurrentFolder() {
                hideFormatGuide();
                closeUploadPanel();
                const selectUrl = `/select/${encodePath(currentPath)}`;
                if (window.EnglishStudyNavigation && typeof window.EnglishStudyNavigation.visit === "function") {
                    window.EnglishStudyNavigation.visit(selectUrl, { history: "none" });
                    return;
                }
                window.location.href = selectUrl;
            }

            function openUploadPanel() {
                if (uploadDialog && !uploadDialog.open) {
                    uploadDialog.showModal();
                }
            }

            function closeUploadPanel() {
                if (uploadDialog) {
                    uploadDialog.close();
                }
            }

            function handleCreateFolder(event) {
                event.preventDefault();
                try {
                    const formData = new FormData(createFolderForm);
                    const name = sanitizeSegment(formData.get("name"), "폴더 이름");
                    const library = loadLocalLibrary();
                    if (hasLocalNameConflict(library, currentPath, name)) {
                        throw new Error("같은 이름의 개인 폴더나 텍스트가 이미 있습니다.");
                    }

                    const path = joinPath(currentPath, name);
                    library.folders[path] = {
                        name,
                        path,
                        parent_path: currentPath,
                        created_at: Date.now(),
                    };
                    saveLocalLibrary(library);
                    createFolderForm.reset();
                    setCreateStatus("이 브라우저에 폴더를 만들었습니다.", "success");
                    refreshCurrentFolder();
                } catch (error) {
                    setCreateStatus(error.message, "error");
                }
            }

            function handleCreateText(event) {
                event.preventDefault();
                try {
                    const formData = new FormData(createTextForm);
                    const name = normalizeTextTitle(formData.get("title"));
                    const content = String(formData.get("content") || "").trim();
                    if (!content) {
                        throw new Error("텍스트 내용을 입력하세요.");
                    }

                    const library = loadLocalLibrary();
                    if (hasLocalNameConflict(library, currentPath, name)) {
                        throw new Error("같은 이름의 개인 폴더나 텍스트가 이미 있습니다.");
                    }

                    const path = joinPath(currentPath, `${name}.txt`);
                    library.texts[path] = {
                        name,
                        path,
                        parent_path: currentPath,
                        content,
                        created_at: Date.now(),
                        updated_at: Date.now(),
                    };
                    saveLocalLibrary(library);
                    createTextForm.reset();
                    setCreateStatus("이 브라우저에 텍스트를 만들었습니다.", "success");
                    refreshCurrentFolder();
                } catch (error) {
                    setCreateStatus(error.message, "error");
                }
            }

            function handleDeleteLocalItem(event) {
                const button = event.target.closest("[data-local-delete]");
                if (!button || !deleteDialogs) {
                    return;
                }

                event.preventDefault();
                const type = button.dataset.localDelete === "folder" ? "folder" : "text";
                pendingDelete = {
                    type,
                    path: normalizePath(button.dataset.localPath || ""),
                    item: button.closest("li"),
                };
                deleteDialogs[type].open();
            }

            function confirmDeleteLocalItem() {
                if (!pendingDelete) {
                    return;
                }
                const { type, path, item } = pendingDelete;
                pendingDelete = null;
                const library = loadLocalLibrary();
                if (type === "folder") {
                    removeLocalFolder(library, path);
                } else {
                    delete library.texts[path];
                }
                saveLocalLibrary(library);
                if (item) {
                    item.classList.add("is-removing");
                }
                window.setTimeout(refreshCurrentFolder, core.motion.duration("--motion-fast"));
            }

            function showFormatGuide() {
                if (formatGuideModal && !formatGuideModal.open) {
                    if (formatCopyStatus) {
                        formatCopyStatus.textContent = "";
                    }
                    formatGuideModal.showModal();
                }
            }

            function showCopyStatus(message, copied) {
                formatCopyStatus.textContent = "";
                void formatCopyStatus.offsetWidth;
                formatCopyStatus.textContent = message;
                const iconUse = copyFormatPrompt.querySelector("use");
                iconUse.setAttribute("href", copied ? "#icon-check" : "#icon-copy");
                window.clearTimeout(copyStatusTimer);
                if (copied) {
                    copyStatusTimer = window.setTimeout(() => {
                        formatCopyStatus.textContent = "";
                        iconUse.setAttribute("href", "#icon-copy");
                    }, 2000);
                }
            }

            async function handleCopyFormatPrompt() {
                if (!aiFormatPrompt || !formatCopyStatus) {
                    return;
                }
                try {
                    if (!navigator.clipboard || !navigator.clipboard.writeText) {
                        throw new Error("Clipboard unavailable");
                    }
                    await navigator.clipboard.writeText(aiFormatPrompt.value);
                    showCopyStatus("복사했습니다.", true);
                } catch (error) {
                    aiFormatPrompt.focus();
                    aiFormatPrompt.select();
                    showCopyStatus("전체 선택했어요. 기기의 복사 기능으로 복사해 주세요.", false);
                }
            }

            function hideFormatGuide() {
                if (formatGuideModal) {
                    formatGuideModal.close();
                }
            }

            function handleDialogBackdropClick(event) {
                const dialog = event.currentTarget;
                if (event.target !== dialog) {
                    return;
                }
                const rect = dialog.getBoundingClientRect();
                if (event.clientX < rect.left || event.clientX > rect.right
                    || event.clientY < rect.top || event.clientY > rect.bottom) {
                    dialog.close();
                }
            }

            if (themePicker) {
                themeButton.addEventListener("click", openThemePicker);
            }
            if (profilePic && profileInfo) {
                profilePic.addEventListener("click", toggleProfile);
                document.addEventListener("click", closeProfile);
                document.addEventListener("keydown", handleProfileKeydown);
            }
            if (createFolderForm) {
                createFolderForm.addEventListener("submit", handleCreateFolder);
            }
            if (createTextForm) {
                createTextForm.addEventListener("submit", handleCreateText);
            }
            if (uploadToggle) {
                uploadToggle.addEventListener("click", openUploadPanel);
            }
            if (closeUpload) {
                closeUpload.addEventListener("click", closeUploadPanel);
            }
            if (uploadDialog) {
                uploadDialog.addEventListener("click", handleDialogBackdropClick);
            }
            if (openFormatGuide) {
                openFormatGuide.addEventListener("click", showFormatGuide);
            }
            if (closeFormatGuide) {
                closeFormatGuide.addEventListener("click", hideFormatGuide);
            }
            if (formatGuideModal) {
                formatGuideModal.addEventListener("click", handleDialogBackdropClick);
            }
            if (copyFormatPrompt) {
                copyFormatPrompt.addEventListener("click", handleCopyFormatPrompt);
            }
            document.addEventListener("click", handleDeleteLocalItem);

            return () => {
                if (themePicker) {
                    themeButton.removeEventListener("click", openThemePicker);
                    themePicker.destroy();
                }
                if (profilePic && profileInfo) {
                    profilePic.removeEventListener("click", toggleProfile);
                    document.removeEventListener("click", closeProfile);
                    document.removeEventListener("keydown", handleProfileKeydown);
                }
                if (createFolderForm) {
                    createFolderForm.removeEventListener("submit", handleCreateFolder);
                }
                if (createTextForm) {
                    createTextForm.removeEventListener("submit", handleCreateText);
                }
                if (uploadToggle) {
                    uploadToggle.removeEventListener("click", openUploadPanel);
                }
                if (closeUpload) {
                    closeUpload.removeEventListener("click", closeUploadPanel);
                }
                if (uploadDialog) {
                    uploadDialog.removeEventListener("click", handleDialogBackdropClick);
                }
                if (openFormatGuide) {
                    openFormatGuide.removeEventListener("click", showFormatGuide);
                }
                if (closeFormatGuide) {
                    closeFormatGuide.removeEventListener("click", hideFormatGuide);
                }
                if (formatGuideModal) {
                    formatGuideModal.removeEventListener("click", handleDialogBackdropClick);
                }
                if (copyFormatPrompt) {
                    copyFormatPrompt.removeEventListener("click", handleCopyFormatPrompt);
                }
                hideFormatGuide();
                closeUploadPanel();
                document.removeEventListener("click", handleDeleteLocalItem);
                window.clearTimeout(copyStatusTimer);
                if (breadcrumbsObserver) {
                    breadcrumbsObserver.disconnect();
                }
                if (deleteDialogs) {
                    deleteDialogs.folder.destroy();
                    deleteDialogs.text.destroy();
                }
                if (noticeBoard) {
                    noticeBoard.destroy();
                }
            };
        },
    };
}());
