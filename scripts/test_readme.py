#!/usr/bin/env python3
# Copyright (C) 2026 DreamInsight24 and NovelHelper contributors
#
# SPDX-License-Identifier: GPL-3.0-or-later
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program.  If not, see <https://www.gnu.org/licenses/>.

"""README 与一键启动脚本的一致性检查。

盯的是上次踩过的坑：文档说「克隆下来就能跑」，但仓库里既没有 `.venv` 也没有
装依赖，读者照着做会直接失败。所以这里要求两份 README 都把「需要自己建虚拟环境
并安装依赖」和 `run.bat` 写清楚，并且 `run.bat` 本身的形态没退化。
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ZH = ROOT / "README.md"
EN = ROOT / "README.en.md"
BAT = ROOT / "run.bat"
REQUIREMENTS = ROOT / "app" / "requirements.txt"

FAILURES: list[str] = []


def check(condition: bool, message: str) -> None:
    print(("[PASS] " if condition else "[FAIL] ") + message)
    if not condition:
        FAILURES.append(message)


def main() -> int:
    for path in (ZH, EN, BAT, REQUIREMENTS):
        check(path.is_file(), f"缺少文件：{path.relative_to(ROOT).as_posix()}")
    if FAILURES:
        return 1

    zh = ZH.read_text(encoding="utf-8")
    en = EN.read_text(encoding="utf-8")

    # 1) 两份 README 要互相链接（语言切换入口）
    check("README.en.md" in zh, "中文 README 顶部应链到英文版")
    check("README.md" in en, "英文 README 顶部应链回中文版")

    # 2) 源码运行必须写清「仓库不含 .venv、要自己装依赖」
    for text, label, words in (
        (zh, "中文", ("`.venv`", "虚拟环境", "app\\requirements.txt")),
        (en, "英文", (".venv", "virtual environment", "requirements.txt")),
    ):
        for word in words:
            check(word in text, f"{label} README 应当提到 {word}")
        check("3.10" in text, f"{label} README 应当写清 Python 版本要求")

    for text, label in ((zh, "中文"), (en, "英文")):
        check("run.bat" in text, f"{label} README 应当写明一键启动脚本 run.bat")

    # 3) 中文 README 里不该再出现「不提供 .bat」这种已被推翻的说法
    check(not re.search(r"不提供\s*`?\.bat", zh), "中文 README 不应再说「不提供 .bat」")
    check(not re.search(r"not provide a `?\.bat", en, re.I),
          "英文 README 不应再说「不提供 .bat」")

    # 4) run.bat：必须是 CRLF、问 y/N、装依赖、可透传参数
    raw = BAT.read_bytes()
    check(b"chcp 65001" in raw, "run.bat 应当先切到 UTF-8 代码页")
    check(raw.count(b"\r\n") > 50 and raw.count(b"\n") == raw.count(b"\r\n"),
          "run.bat 必须是纯 CRLF（LF 的标签在某些 cmd 上会失效）")
    bat = raw.decode("utf-8")
    check("set /p" in bat, "run.bat 安装依赖前必须询问 y/N")
    check("venv" in bat, "run.bat 应当自己创建虚拟环境")
    check('"%PYEXE%" -m pip install -r "%REQ%"' in bat, "run.bat 应当按 requirements 安装依赖")
    check('"%PYEXE%" app\\run.py%PASSARGS%' in bat, "run.bat 应当启动 app\\run.py")
    check("%*" not in bat or "shift" in bat, "run.bat 透传参数时要处理 --reinstall 的 shift")
    # 带参数时是自动化调用，结尾不能停下来等按键，否则脚本会挂住；双击（无参数）才 pause。
    bare_pause = [line for line in bat.splitlines() if line.strip().lower() == "pause"]
    check(not bare_pause, "run.bat 不应出现无条件 pause（会让带参数的调用挂住）")
    check("if defined INTERACTIVE pause" in bat and 'if "%~1"==""' in bat,
          "run.bat 应当只在双击（无参数）时 pause，带参数时直接返回退出码")

    # 5) 依赖清单里的三件套与 README 的说明对得上
    manifest = REQUIREMENTS.read_text(encoding="utf-8").lower()
    for package in ("pyyaml", "pywebview", "openai"):
        check(package in manifest, f"app/requirements.txt 应包含 {package}")

    print()
    if FAILURES:
        print(f"失败 {len(FAILURES)} 项")
        return 1
    print("README / run.bat 一致性检查通过")
    return 0


if __name__ == "__main__":
    sys.exit(main())
