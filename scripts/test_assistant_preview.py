"""Verify preview against the first assistant request, with no live model or user data."""
import json
import os
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app"))


def main():
    with tempfile.TemporaryDirectory() as home:
        os.environ.update(NOVELHELPER_HOME=home, NOVELHELPER_DATA=str(Path(home) / "data"))
        from novelhelper import ai, history, store
        from novelhelper.server._assistant import _AssistantMixin

        store.ensure_dirs()
        store.open_novel(store.create_novel("Preview")["id"])
        store.save("characters", {"items": [
            {"id": "ch_a", "name": "A", "content": "selected prose"},
            {"id": "ch_b", "name": "B", "content": "excluded prose"},
        ]})
        session = history.create_session("Test", "assistant")
        history.append_turn(session["id"], mode="assistant", user_prompt="Earlier", output="Before")
        history.append_turn(session["id"], mode="assistant", user_prompt="Old failure",
                            output="&lt;｜｜DSML｜｜ calls&gt;")
        body = {"session_id": session["id"], "prompt": "  Write  ", "selection": {
            "setting_categories": ["characters"], "record_selections": {"characters": ["ch_a"]},
            "extra": "No rain", "project_files": [{"path": "a.txt", "content": "file prose"}],
        }}
        frames = []
        preview = {}
        handler = _AssistantMixin()
        handler._body = lambda: body
        handler._json = preview.update
        handler._stream_start = handler._stream_end = lambda: None
        handler._stream_open = True
        handler._stream_write = frames.append
        handler._assistant_preview()
        assert len(preview["history"]) == 2
        assert "excluded prose" not in preview["user"]
        for part in ("selected prose", "file prose", "No rain", "Write"):
            assert preview["user"].count(part) == 1, preview["user"]
        expected = [{"role": "system", "content": preview["system"]}, *preview["history"],
                    {"role": "user", "content": preview["user"]}]
        with patch.object(ai, "chat_settings", return_value={"text": json.dumps({"reply": "OK"})}) as chat:
            handler._assistant_stream()
            assert frames[-1]["type"] == "done", frames
            assert chat.call_args.args[2] == expected
        turn = history.load_session(session["id"])["turns"][-1]
        assert turn["user_prompt"] == "Write"
        body["selection"] = {"setting_categories": [], "record_selections": {"characters": ["ch_a"]}}
        handler._assistant_preview()
        assert preview["user"] == "Write"
        print("PASS: assistant preview, selection, files, history and model input agree")


if __name__ == "__main__":
    main()
