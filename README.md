# custom-obsidian-config

Basic note와 회계사를 비롯한 여러 vault에서 같은 커스텀 편집 환경을 쓰는 공통 원본입니다. 각 vault에는 실제 파일을 복사하므로 iCloud와 모바일에서도 심볼릭 링크가 필요하지 않습니다. 자동 양방향 동기화는 하지 않습니다. 공통 원본을 수정한 뒤 다시 적용합니다.

## 공통 설정 적용

Obsidian을 종료한 상태에서 이 폴더 안에서 실행합니다.

```sh
python3 install.py --all --check  # 등록된 vault와 비교만 하기
python3 install.py --all          # 등록된 모든 vault에 적용
python3 install.py "/path/to/another-vault"  # 다른 vault에 적용
```

`--check`는 차이가 있으면 종료 코드 1, 모두 같으면 0입니다. `vaults.local.json`에는 이 컴퓨터의 Basic note와 회계사를 등록해 두었습니다. 새로운 vault도 아래 형식으로 추가할 수 있습니다. 상위 Documents 폴더는 vault 두 개를 포함하는 예전 등록 항목이라 일괄 적용 대상에서 제외했습니다.

```json
[
  {"path": "/path/to/Basic note", "profile": "basic-note"},
  {"path": "/path/to/another-vault"}
]
```

기본 적용은 새 노트·첨부파일·일일 노트·템플릿 경로, 노트 본문, 외부 서비스 연결 정보, Anki 복습 기록을 보존합니다. `basic-note` 프로필은 기존 방식의 `Rough Notes`(작성 중), `Full Note`(정리된 노트), `Project`, `DailyNote`, `Templete`, `Sorce` 이름을 유지합니다. 새 노트는 `Rough Notes`, 일반 첨부파일은 `Sorce`에 저장합니다. Git 및 iCal 자동 전송 플러그인은 비활성화합니다. 템플릿 문서를 생성하거나 기존 노트를 초기화하는 기능은 설치기에 없습니다.

설치기는 전체 배포 파일과 적용 대상을 먼저 검증하고, 변경 파일을 `~/Obsidian Backups/config-날짜/`에 보관합니다. 적용 실패 시 이전 파일로 자동 복원합니다. 나중에 직접 되돌리려면 Obsidian을 종료한 뒤 실행합니다.

```sh
python3 install.py --restore "/path/to/config-backup"
```

## 폴더 역할

| 폴더 | 내용 |
| --- | --- |
| `config/` | 공통 편집 설정, 단축키, 플러그인 환경설정, CSS |
| `plugins/` | 직접 수정하는 커스텀 플러그인 소스와 검증 코드 |
| `bundle/` | 각 vault에 배포하는 플러그인 32개와 Things 테마 |
| `upstream/` | 커스텀 패치 재생성에 쓰는 고정 버전 원본 |
| `profiles/` | vault 용도별 경로 등 공통 설정의 예외 |
| `platform/` | 기존에 사용하던 macOS 입력기 전환 도구 |
| `history/` | 예전 개별 작업 폴더와 실험·백업 기록. 개인 자료가 포함된 로컬 이력 |
| `.local/` | 이 컴퓨터의 작업·검증 기록 |

`history/`, `.local/`, `vaults.local.json`은 Git 공유 대상에서 제외합니다. 다른 사람과 공유할 때도 이 세 항목과 `.git/`을 제외합니다. 배포 영역에는 실제 vault의 노트·첨부파일·인증 정보를 넣지 않습니다. 플러그인을 공식 버전으로 업데이트하면 커스텀 수정이 덮어써질 수 있으므로 이 폴더에서 배포본을 관리합니다.

소스를 변경했다면 다음 순서로 재생성하고 적용합니다. `build.py`는 항상 고정 원본에서 빌드하므로 이미 수정된 vault 플러그인에 패치를 중복 적용하지 않습니다.

```sh
python3 build.py
python3 -m unittest test_install.py
python3 install.py --all --check
python3 install.py --all
```

Anki 덱과 모델 이름은 각 vault 이름으로 구분합니다. 이 설치 과정에서는 Anki 전송을 실행하지 않습니다. macOS 입력기 도구 경로도 각 vault에 맞춰 생성합니다. 현재 포함된 입력기 실행 파일은 이 Mac에서 쓰던 것으로, 다른 아키텍처에서는 `plugins/vim-im-control/im-select.m`으로 다시 빌드해야 합니다.

## 포함된 기능

- `config/`: Vim 모드, 단축키, 테마 색상, Notebook Navigator, Spaced Repetition 설정과 CSS 스니펫
- `plugins/spaced-repetition-anki/`: Markdown·수식·이미지·표·중첩 목록 카드 파서와 AnkiConnect 동기화
- `plugins/paste-mode-tables/`: 목록 안 표 붙여넣기, 실제 셀 편집, `<`·`^` 마커 기반 셀 병합
- `plugins/list-marker-input/`: `-`와 `1.` 목록 전환 및 `1. → a. → i.` 중첩 번호 표시
- `plugins/navigator-vim-keys/`: 폴더에서 `j/k/h/l`, `Space`로 파일 목록 확정, `Enter`로 노트 열기
- `plugins/vim-im-control/`: Vim의 `Esc`, `o`, `O`와 macOS 한글 입력기 전환 보정
- `plugins/outliner-vim-lists/`: Outliner의 `o/O`가 현재 목록 기호·들여쓰기·숨은 카드 메타데이터를 유지하도록 보정

## 요구 버전

- Obsidian 1.11.7 이상
- Spaced Repetition 1.15.4
- Paste Mode 5.0.2
- Notebook Navigator 3.2.2
- Outliner 4.10.2
- macOS에서 Anki 전송 시 Anki와 AnkiConnect

패치 스크립트는 지정된 버전의 원본 구조를 확인한 뒤 빌드합니다. 필요한 원본과 배포본이 이 폴더에 포함되어 있어 대상 vault에 같은 버전을 미리 설치할 필요는 없습니다.

## 설치

보관함을 닫은 뒤 실행합니다. 설치기는 변경 대상만 시간별 백업 폴더에 복사하고 설정과 커스텀 플러그인을 적용합니다.

```sh
python3 install.py "/path/to/vault"
```

macOS의 `vim-im-control`용 `im-select`는 보관된 실행 파일을 사용합니다. 실행 파일이 없을 때 새로 빌드하려면 사용 가능한 Xcode Command Line Tools의 `clang`이 필요합니다.

설치 후 Obsidian을 다시 열고 커뮤니티 플러그인을 활성화합니다. Anki 전체 동기화 단축키는 `Ctrl+Shift+A`입니다. iOS에서는 같은 파서와 Obsidian 복습을 사용하지만 로컬 AnkiConnect 전송 명령은 표시하지 않습니다.

## 카드 문법

```markdown
#flashcards/이론/원가

한 줄 질문 :: 답

여러 줄 질문
???
답과 표, 이미지, 수식

문장 속 {{빈칸}}
같은 카드로 묶기 {{1;;첫 답}} / {{1;;둘째 답}}
```

`#flashcards/이론/원가`는 `<보관함 이름>::이론::원가` Anki 덱으로 전송됩니다. 첫 동기화에서 `<!--ANKI:...-->` 식별자가 노트에 추가되며 이후 내용과 덱만 갱신하고 Anki 학습 일정은 유지합니다. 전송 후 Anki 동기화도 이어서 요청합니다.

`::`, `:::`, `???`, `????` 카드에는 최상위부터 현재 항목까지 모든 부모 목록이 표시됩니다. 중첩 카드도 같은 규칙을 따르며 형제 목록은 문맥에 포함하지 않습니다. `::`와 `:::`의 질문과 답은 같은 줄에 이어 표시됩니다.

## 표 병합

Obsidian의 표 셀을 드래그한 뒤 우클릭하여 **셀 병합** 또는 **병합 해제**를 선택합니다. 원문에는 병합된 셀을 나타내는 마커가 저장됩니다.

- `<`: 왼쪽 셀에 병합
- `^`: 위쪽 셀에 병합

이 표기법은 표준 Markdown 확장이므로 다른 Markdown 앱에서는 마커가 글자로 보일 수 있습니다.

## 테스트

```sh
node --test plugins/list-marker-input/verify-rules.cjs
node --test plugins/paste-mode-tables/verify-list.cjs \
  plugins/paste-mode-tables/verify-cell-ranges.cjs \
  plugins/paste-mode-tables/verify-merge.cjs
node --test plugins/vim-im-control/verify-fast-open.cjs
```

Spaced Repetition 테스트는 먼저 패치된 번들을 만든 다음 실행합니다.

```sh
python3 build.py
OSR_BUNDLE=bundle/plugins/obsidian-spaced-repetition/main.js \
  node --test plugins/spaced-repetition-anki/verify.cjs
```

## 업스트림

- [Spaced Repetition](https://github.com/st3v3nmw/obsidian-spaced-repetition)
- [Paste Mode](https://github.com/jglev/obsidian-paste-mode)
- [Notebook Navigator](https://github.com/johansan/notebook-navigator)
- [Outliner](https://github.com/vslinko/obsidian-outliner)
- [Vim IM Control](https://github.com/hideakitai/obsidian-vim-im-control)
- [im-select](https://github.com/daipeihust/im-select)

각 업스트림에서 가져온 코드에는 해당 프로젝트의 라이선스가 적용됩니다. `vim-im-control`과 `im-select`의 라이선스 전문은 해당 폴더에 보존했습니다.
