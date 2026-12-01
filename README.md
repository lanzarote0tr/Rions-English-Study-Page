# Rion's English

영어 지문을 필기, 글쓰기, 단어 채우기, 한줄 해석 방식으로 학습하는 Flask 웹 애플리케이션입니다.

## 실행

Python 3.12 이상을 권장합니다.

```bash
python -m venv venv
source venv/bin/activate
python -m pip install -r requirements.txt
flask --app app run --debug
```

운영 환경에서는 Flask 개발 서버 대신 Gunicorn을 사용합니다.

```bash
gunicorn --bind 0.0.0.0:5000 app:app
```

Docker로 실행할 수도 있습니다.

```bash
docker build -t rions-english-study .
docker run --rm -p 5000:5000 rions-english-study
```

## 학습 자료 형식

`texts/` 아래의 `.txt` 파일은 영어 문장과 한국어 해석을 한 줄씩 번갈아 저장합니다.
단어 채우기 문제로 사용할 단어는 `**단어**` 형식으로 표시합니다.

```text
Can I use the temporary parking lot?
임시 주차장을 이용할 수 있나요?
I would like to **request** a temporary parking space.
저는 임시 주차 공간을 요청하고 싶습니다.
```

웹 화면에서 만든 폴더와 텍스트는 서버가 아닌 현재 브라우저의 `localStorage`에만 저장됩니다.
학습 진도(글쓰기 입력, 채운 빈칸, 한줄 해석 위치)는 현재 브라우저의 `localStorage`에 글별로 저장되어 다시 열어도 이어서 할 수 있습니다. 처음부터 다시 하려면 각 모드의 `초기화` 버튼을 사용합니다. 글 내용이 바뀌면 저장된 진도는 무시됩니다. 모드를 끝냈을 때 나오는 완료 축하 팝업은 학습 화면의 더보기(⋯) 메뉴에서 끌 수 있습니다.

조합 단축키는 모든 학습 모드에서 `Alt`(Mac은 `⌥`)를 씁니다. `Shift`는 대문자 입력에 남겨 둡니다. 단어 채우기는 둥근 따옴표(`’`)나 긴 대시가 들어간 정답도 키보드의 `'`, `-`로 입력하면 맞은 것으로 처리하고, 입력 중에는 정답의 앞부분과 일치하는 한 틀림 표시를 하지 않습니다. `Enter`는 아직 못 푼 다음 빈칸으로 이동합니다. 한줄 해석에서는 `해석 가리기`를 켜고 `Space`나 클릭으로 해석을 하나씩 확인할 수 있습니다.

필기가 기본 학습 탭입니다. 본문에서 원하는 부분을 먼저 선택한 뒤 밑줄(`U`), 하이라이트(`H`), 네모 치기(`S`) 버튼을 누르거나 해당 단축키를 입력해 적용할 수 있습니다. 이미 같은 필기가 있는 범위를 선택하고 같은 도구를 다시 누르면 그 필기가 지워집니다. 선택한 범위의 필기는 `D`, 글 전체의 필기는 `Alt+D`로 지울 수 있으며 전체 삭제 전에는 확인 팝업이 표시됩니다. 밑줄이나 네모 친 부분을 클릭하면 같은 색의 작은 메모를 붙일 수 있습니다. 필기 내용은 현재 브라우저의 `localStorage`에 글별로 저장됩니다.

## 공지사항

목록 화면의 `공지` 버튼과 학습 화면 ⋯ 메뉴의 `공지사항`에서 볼 수 있습니다. 공지는 `app.py`의 `NOTICES`에 최신 글이 맨 앞에 오도록 추가합니다. 새 `id`로 공지를 올리면 아직 읽지 않은 사용자에게 빨간 점이 표시됩니다.

## 보조 스크립트

- `scripts/refine_text_files.py`: `texts/`의 영어 본문에서 핵심 단어를 다시 선정해 표시합니다. 원본 파일을 직접 수정하므로 실행 전에 별도 백업이나 버전 관리 상태를 확인하세요.
- `scripts/extract_mock_exam_texts.py`: PDF에서 모의고사 지문을 추출합니다. 시스템에 `pdftotext`가 필요합니다.
- `scripts/extract_filled_blanks_json.py`: 지정된 JSON 자료를 학습용 텍스트로 변환합니다.

## 검증

```bash
python -m unittest discover -s tests -v
python -m compileall -q app.py content.py scripts
node --check static/js/theme-init.js
node --check static/js/core.js
node --check static/js/select.js
node --check static/js/annotations.js
node --check static/js/study.js
node --check static/js/navigation.js
```
