# custom-obsidian-config

여러 Obsidian vault에 공통 설정과 커스텀 플러그인을 복사해 적용하는 저장소입니다. 심볼릭 링크나 자동 동기화 대신 원본 수정 후 재적용하는 방식입니다.

## 사용법

Obsidian을 종료한 뒤 실행합니다.

```sh
python3 install.py --all --check   # 적용 상태 비교
python3 install.py --all           # 등록된 모든 vault에 적용
python3 install.py "/path/to/vault" # 특정 vault에 적용
python3 install.py --restore "/path/to/backup" # 백업에서 복원
```

설치 시 변경 파일은 `~/Obsidian Backups/config-날짜/`에 자동 백업됩니다.

플러그인 소스(`plugins/`)를 수정했다면 다음 순서로 배포본을 다시 만듭니다.

```sh
python3 build.py
python3 -m unittest test_install.py
python3 install.py --all
```

## 폴터

- `config/` 공통 설정·단축키·테마·CSS
- `plugins/` 커스텀 플러그인 소스
- `bundle/` 배포용 플러그인 번들
- `profiles/` vault별 설정 예외

## 기능

Vim 모드·한글 입력기 보정, Anki 카드 동기화, 표 셀 병합·붙여넣기, Outliner·Navigator Vim 키, Excalidraw 마크다운 라벨([단축키 가이드](EXCALIDRAW-GUIDE.md)), Inkling 손글씨 필기 지원.

요구 버전: Obsidian 1.7.0 이상.
