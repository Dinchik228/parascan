"""Telegram-бот: задачи с телефона -> Claude Code на компьютере.

Каждое сообщение боту уходит в `claude -p` в рабочей папке,
ответ Claude приходит обратно в Telegram. Разговор продолжается
(--resume), пока не нажмёте /new.
"""
import asyncio
import json
import os
import shutil
import sys
from pathlib import Path

from dotenv import load_dotenv
from telegram import Update
from telegram.constants import ChatAction
from telegram.ext import (Application, CommandHandler, ContextTypes,
                          MessageHandler, filters)

BASE = Path(__file__).resolve().parent
load_dotenv(BASE / ".env")

TOKEN = os.getenv("TELEGRAM_TOKEN", "").strip()
ALLOWED = {int(x) for x in os.getenv("ALLOWED_USER_ID", "").replace(" ", "").split(",") if x}
WORK_DIR = os.path.expanduser(os.getenv("WORK_DIR", "~"))
PERMISSION_MODE = os.getenv("PERMISSION_MODE", "acceptEdits")
TIMEOUT = int(os.getenv("TIMEOUT_MINUTES", "30")) * 60
CLAUDE = shutil.which(os.getenv("CLAUDE_CMD", "claude"))
STATE_FILE = BASE / "state.json"

TG_LIMIT = 4000


def load_state() -> dict:
    try:
        return json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


def save_state() -> None:
    STATE_FILE.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")


state = load_state()          # {chat_id: {"session": ..., "dir": ...}}
running: dict[str, asyncio.subprocess.Process] = {}


def chat_state(chat_id: int) -> dict:
    return state.setdefault(str(chat_id), {"session": None, "dir": WORK_DIR})


def allowed(update: Update) -> bool:
    return update.effective_user is not None and update.effective_user.id in ALLOWED


async def deny(update: Update) -> None:
    await update.message.reply_text(
        f"Нет доступа. Ваш Telegram ID: {update.effective_user.id}\n"
        "Впишите его в ALLOWED_USER_ID в файле .env и перезапустите бота.")


async def send_long(update: Update, text: str) -> None:
    text = text.strip() or "(пустой ответ)"
    for i in range(0, len(text), TG_LIMIT):
        await update.message.reply_text(text[i:i + TG_LIMIT])


async def keep_typing(update: Update, stop: asyncio.Event) -> None:
    while not stop.is_set():
        try:
            await update.effective_chat.send_action(ChatAction.TYPING)
        except Exception:
            pass
        try:
            await asyncio.wait_for(stop.wait(), timeout=4)
        except asyncio.TimeoutError:
            pass


async def run_claude(prompt: str, cs: dict, key: str) -> str:
    args = [CLAUDE, "-p", "--output-format", "json", "--permission-mode", PERMISSION_MODE]
    if cs.get("session"):
        args += ["--resume", cs["session"]]
    # Текст задачи идёт через stdin, а не аргументом: так спецсимволы
    # в сообщении не попадут в командную строку Windows.
    proc = await asyncio.create_subprocess_exec(
        *args, cwd=cs["dir"],
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE)
    running[key] = proc
    try:
        out, err = await asyncio.wait_for(proc.communicate(prompt.encode("utf-8")), TIMEOUT)
    except asyncio.TimeoutError:
        proc.kill()
        return f"⏱ Claude не уложился в {TIMEOUT // 60} мин, задача остановлена."
    finally:
        running.pop(key, None)

    if not out.strip():
        msg = err.decode("utf-8", "replace").strip()
        return f"❌ Claude завершился с ошибкой:\n{msg[-1500:] or 'остановлен'}"
    try:
        data = json.loads(out.decode("utf-8", "replace"))
    except json.JSONDecodeError:
        return out.decode("utf-8", "replace") or err.decode("utf-8", "replace")

    if data.get("session_id"):
        cs["session"] = data["session_id"]
        save_state()
    result = data.get("result") or ""
    if data.get("is_error"):
        result = "❌ " + (result or data.get("subtype", "ошибка"))
    cost = data.get("total_cost_usd")
    if cost:
        result += f"\n\n— ${cost:.3f}"
    return result


async def on_text(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not allowed(update):
        return await deny(update)
    key = str(update.effective_chat.id)
    if key in running:
        return await update.message.reply_text("Claude ещё работает над прошлой задачей. /stop — прервать.")
    cs = chat_state(update.effective_chat.id)
    stop = asyncio.Event()
    typing = asyncio.create_task(keep_typing(update, stop))
    try:
        answer = await run_claude(update.message.text, cs, key)
    except Exception as e:  # чтобы бот не падал из-за одной задачи
        answer = f"❌ {type(e).__name__}: {e}"
    finally:
        stop.set()
        await typing
    await send_long(update, answer)


async def cmd_start(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not allowed(update):
        return await deny(update)
    cs = chat_state(update.effective_chat.id)
    await update.message.reply_text(
        "Пишите задачу — я передам её Claude Code на компьютере.\n\n"
        "/new — начать новый разговор\n"
        "/dir <путь> — сменить рабочую папку\n"
        "/status — текущая папка и разговор\n"
        "/stop — прервать задачу\n\n"
        f"Папка: {cs['dir']}")


async def cmd_new(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not allowed(update):
        return await deny(update)
    chat_state(update.effective_chat.id)["session"] = None
    save_state()
    await update.message.reply_text("Начинаем новый разговор.")


async def cmd_dir(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not allowed(update):
        return await deny(update)
    cs = chat_state(update.effective_chat.id)
    if not context.args:
        return await update.message.reply_text(f"Папка: {cs['dir']}\nСменить: /dir C:\\Users\\...\\Проект")
    path = Path(os.path.expanduser(" ".join(context.args)))
    if not path.is_absolute():
        path = Path(cs["dir"]) / path
    if not path.is_dir():
        return await update.message.reply_text(f"Нет такой папки: {path}")
    cs["dir"], cs["session"] = str(path.resolve()), None
    save_state()
    await update.message.reply_text(f"Папка: {cs['dir']}\nРазговор начат заново.")


async def cmd_status(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not allowed(update):
        return await deny(update)
    cs = chat_state(update.effective_chat.id)
    busy = "работает" if str(update.effective_chat.id) in running else "свободен"
    await update.message.reply_text(
        f"Папка: {cs['dir']}\nРазговор: {cs['session'] or 'новый'}\n"
        f"Claude: {busy}\nРежим разрешений: {PERMISSION_MODE}")


async def cmd_stop(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not allowed(update):
        return await deny(update)
    proc = running.get(str(update.effective_chat.id))
    if not proc:
        return await update.message.reply_text("Сейчас ничего не выполняется.")
    proc.kill()
    await update.message.reply_text("Остановлено.")


def main() -> None:
    if not TOKEN:
        sys.exit("Нет TELEGRAM_TOKEN в .env")
    if not CLAUDE:
        sys.exit("Не найден claude. Установите Claude Code: npm install -g @anthropic-ai/claude-code")
    if not ALLOWED:
        print("ALLOWED_USER_ID пуст: напишите боту /start, он пришлёт ваш ID.")
    app = Application.builder().token(TOKEN).build()
    app.add_handler(CommandHandler("start", cmd_start))
    app.add_handler(CommandHandler("help", cmd_start))
    app.add_handler(CommandHandler("new", cmd_new))
    app.add_handler(CommandHandler("dir", cmd_dir))
    app.add_handler(CommandHandler("status", cmd_status))
    app.add_handler(CommandHandler("stop", cmd_stop))
    app.add_handler(MessageHandler(filters.TEXT & ~filters.COMMAND, on_text))
    print(f"Бот запущен. Claude: {CLAUDE}. Папка по умолчанию: {WORK_DIR}")
    app.run_polling(drop_pending_updates=True)


if __name__ == "__main__":
    main()
