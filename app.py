import logging
import time
from datetime import datetime, timezone
from pathlib import Path

from flask import Flask, jsonify, redirect, render_template, request, send_from_directory, url_for
from werkzeug.exceptions import HTTPException

from content import build_browse_payload, build_text_payload, normalize_study_mode

logging.basicConfig(
    level=logging.INFO,
    format='%(message)s',
)
logger = logging.getLogger(__name__)

app = Flask(__name__)

STATIC_ASSET_FILES = (
    "css/base.css",
    "css/select.css",
    "css/study.css",
    "js/theme-init.js",
    "js/core.js",
    "js/select.js",
    "js/annotations.js",
    "js/study.js",
    "js/navigation.js",
    "img/favicon.ico",
    "img/icon-192.png",
    "img/apple-touch-icon.png",
)

SITE_NAME = "Rion's English"

# Newest first. A new id makes the unread dot appear again for every visitor.
NOTICES = (
    {
        "id": "2026-12-07-syntax-decoding",
        "date": "2026-12-07",
        "title": "Syntax Decoding 문장이 추가됐어요",
        "items": (
            "SyntaxDecoding 폴더에 구문 분석 문장 54개를 Part A~E 다섯 개 글로 나눠 넣었습니다. 문장마다 01~54 번호가 붙어 있습니다.",
            "필기·글쓰기·단어 채우기에서는 문장 사이가 한 줄씩 띄어져 보입니다. 한줄 해석은 예전처럼 한 문장씩 나옵니다.",
            "이 문장들의 한국어 해석은 해설지 없이 직접 번역한 것입니다.",
            "개인 텍스트에도 \\n을 적으면 그 자리에서 줄이 바뀝니다. \\n\\n처럼 두 번 적으면 빈 줄이 생깁니다.",
        ),
    },
    {
        "id": "2026-12-01-alt-shortcuts",
        "date": "2026-12-01",
        "title": "단축키가 Shift에서 Alt로 바뀌었어요",
        "items": (
            "글을 쓰다 대문자를 입력할 때 단축키가 잘못 실행되지 않도록, Shift를 쓰던 조합 단축키를 모두 Alt(Mac은 ⌥)로 바꿨습니다.",
            "공통: 목록으로 Alt+E, 전체화면 Alt+F, 이전/다음 학습 모드 Alt+, / Alt+.",
            "필기: 한글 해석 Alt+K, 전체 필기 지우기 Alt+D",
            "단어 채우기: 한글 해석 Alt+K, 미리보기 Alt+H, 앞글자만 보기 Alt+I, 이전/다음 빈칸 Alt+← / Alt+→",
            "한줄 해석: 해석 가리기 Alt+K",
            "U·H·S·D처럼 한 키로 쓰는 단축키와 방향키, Space, Enter, Ctrl+← / →는 그대로입니다.",
            "전체 목록은 학습 화면 ⋯ 메뉴의 '단축키'에서 볼 수 있습니다.",
        ),
    },
)


@app.context_processor
def _inject_static_assets():
    static_root = Path(app.static_folder)
    version = max((static_root / filename).stat().st_mtime_ns for filename in STATIC_ASSET_FILES)

    def static_asset(filename: str) -> str:
        return url_for("static", filename=filename, v=version)

    return {
        "site_name": SITE_NAME,
        "notices": NOTICES,
        "static_asset": static_asset,
        "static_asset_version": version,
    }


@app.before_request
def _start_timer():
    request._start_time = time.monotonic()


@app.after_request
def _prepare_response(response):
    response.headers.setdefault(
        "Content-Security-Policy",
        "default-src 'self'; "
        "base-uri 'self'; "
        "connect-src 'self'; "
        "form-action 'self'; "
        "frame-ancestors 'none'; "
        "img-src 'self'; "
        "object-src 'none'; "
        "script-src 'self'; "
        "style-src 'self' 'unsafe-inline'",
    )
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "same-origin")
    response.headers.setdefault(
        "Permissions-Policy",
        "camera=(), geolocation=(), microphone=()",
    )
    if request.is_secure:
        response.headers.setdefault(
            "Strict-Transport-Security",
            "max-age=31536000; includeSubDomains",
        )

    duration_ms = int((time.monotonic() - request._start_time) * 1000)
    now = datetime.now(timezone.utc).strftime("%d/%b/%Y:%H:%M:%S +0000")
    logger.info(
        '%s - - [%s] "%s %s %s" %d %s "%s" "%s" %dms',
        request.remote_addr,
        now,
        request.method,
        request.full_path.rstrip("?"),
        request.environ.get("SERVER_PROTOCOL", "HTTP/1.1"),
        response.status_code,
        response.content_length if response.content_length is not None else "-",
        request.referrer or "-",
        request.user_agent,
        duration_ms,
    )
    return response


@app.errorhandler(HTTPException)
def _handle_http_exception(error: HTTPException):
    if request.path.startswith("/api/"):
        response = jsonify({"message": error.description})
        response.status_code = error.code or 500
        return response
    return error


def _render_select_page(subdirectory: str = "") -> str:
    return render_template("select.html", browse=build_browse_payload(subdirectory, allow_missing=True))


def _render_study_page(text_path: str, mode: str | None) -> str:
    study_mode = normalize_study_mode(mode)
    return render_template(
        "study.html",
        text=build_text_payload(text_path),
        mode=study_mode,
    )


@app.route("/")
def index() -> str:
    return _render_select_page("")


@app.get("/favicon.ico")
def favicon():
    return send_from_directory(Path(app.static_folder) / "img", "favicon.ico", mimetype="image/vnd.microsoft.icon")


@app.route("/select/")
@app.route("/select/<path:subdirectory>")
def select_page(subdirectory: str = "") -> str:
    return _render_select_page(subdirectory)


@app.route("/study/<path:text_path>")
def study_page(text_path: str) -> str:
    return _render_study_page(text_path, request.args.get("mode"))


@app.route("/practice/<path:text_path>")
def legacy_practice_page(text_path: str):
    return redirect(url_for("study_page", text_path=text_path, mode="practice"), code=302)


@app.route("/fill/<path:text_path>")
def legacy_fill_page(text_path: str):
    return redirect(url_for("study_page", text_path=text_path, mode="fill"), code=302)


@app.route("/line/<path:text_path>")
def legacy_line_page(text_path: str):
    return redirect(url_for("study_page", text_path=text_path, mode="line"), code=302)


@app.get("/api/browse/")
@app.get("/api/browse/<path:subdirectory>")
def browse_api(subdirectory: str = ""):
    return jsonify(build_browse_payload(subdirectory))


@app.get("/api/text/<path:text_path>")
def text_api(text_path: str):
    return jsonify(build_text_payload(text_path))


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000)
