import json
from pathlib import Path

# ============================================================
# パス設定（スクリプトと同じディレクトリを基準にする）
# ============================================================
BASE_DIR = Path(__file__).resolve().parent
CHARACTER_JSON = BASE_DIR / "character.json"
CDATA_JSON = BASE_DIR / "cdata.json"
IMAGE_DIR = BASE_DIR / "image"


def load_json(path: Path) -> dict:
    if not path.exists():
        raise FileNotFoundError(f"ファイルが見つかりません: {path}")
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def main():
    # 1. JSONファイルの読み込み
    char_data = load_json(CHARACTER_JSON)
    cdata = load_json(CDATA_JSON)

    if not IMAGE_DIR.is_dir():
        raise FileNotFoundError(f"imageフォルダが見つかりません: {IMAGE_DIR}")

    # 2. 各JSONからキャラクター名の集合を作成
    # character.json の "character" 配下の全作者リストからキャラ名を抽出
    char_names = set()
    authors_dict = char_data.get("character", {})
    for author, names in authors_dict.items():
        if isinstance(names, list):
            char_names.update(names)

    # cdata.json のキー（キャラ名）を抽出
    cdata_names = set(cdata.keys())

    # ------------------------------------------------------------
    # チェック①: character.json にあるが cdata.json にないキャラ
    # ------------------------------------------------------------
    only_in_character = sorted(char_names - cdata_names)

    # ------------------------------------------------------------
    # チェック②: cdata.json にあるが character.json にないキャラ
    # ------------------------------------------------------------
    only_in_cdata = sorted(cdata_names - char_names)

    # ------------------------------------------------------------
    # チェック③: 両方にあるが、対応する画像ファイルが image フォルダにないキャラ
    # ------------------------------------------------------------
    in_both = sorted(char_names & cdata_names)
    missing_images = []

    for name in in_both:
        info = cdata.get(name, {})
        image_filename = info.get("image", "").strip() if isinstance(info, dict) else ""

        if not image_filename:
            missing_images.append((name, "（image未設定）"))
        elif not (IMAGE_DIR / image_filename).is_file():
            missing_images.append((name, image_filename))

    # ============================================================
    # 結果出力
    # ============================================================
    print("============================================================")
    print(" 整合性チェック結果")
    print("============================================================\n")

    print(f"【1】character.json にあるが cdata.json にないキャラ ({len(only_in_character)}件)")
    if only_in_character:
        for name in only_in_character:
            print(f"  - {name}")
    else:
        print("  なし（問題ありません）")

    print(f"\n【2】cdata.json にあるが character.json にないキャラ ({len(only_in_cdata)}件)")
    if only_in_cdata:
        for name in only_in_cdata:
            print(f"  - {name}")
    else:
        print("  なし（問題ありません）")

    print(f"\n【3】両方にあるが imageフォルダに画像がないキャラ ({len(missing_images)}件)")
    if missing_images:
        for name, img_name in missing_images:
            print(f"  - {name}  (指定画像: {img_name})")
    else:
        print("  なし（問題ありません）")

    print("\n============================================================")


if __name__ == "__main__":
    main()