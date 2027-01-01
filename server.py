# -*- coding: utf-8 -*-
"""契约罗盘本地服务。

职责：
  1. 托管 index.html / assets 等静态文件；
  2. 代理 DeepSeek Chat Completions，浏览器端不接触 API Key；
  3. 把 API Key 保存在当前用户的 ~/.contract-compass/config.json，而不是网页文件里。

只监听 127.0.0.1，不对外网开放。用法：
    python server.py --open
    python server.py --port 8765
"""

import argparse
import json
import os
import sys
import threading
import urllib.error
import urllib.request
import urllib.parse
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
BASE_URL = "https://api.deepseek.com"
DEFAULT_MODEL = "deepseek-flash"
MODELS = [
    {"id": "deepseek-flash", "name": "DeepSeek V4.1 Flash"},
    {"id": "deepseek-v4-pro", "name": "DeepSeek V4 Pro"},
]
MODEL_IDS = [item["id"] for item in MODELS]
CONFIG_DIR = os.environ.get("CONTRACT_COMPASS_HOME") or os.path.join(os.path.expanduser("~"), ".contract-compass")
CONFIG_PATH = os.environ.get("CONTRACT_COMPASS_CONFIG") or os.path.join(CONFIG_DIR, "config.json")
MAX_BODY_BYTES = 8 * 1024 * 1024


def read_config():
    try:
        with open(CONFIG_PATH, "r", encoding="utf-8") as handle:
            value = json.load(handle)
            return value if isinstance(value, dict) else {}
    except (IOError, OSError, ValueError):
        return {}


def write_config(config):
    directory = os.path.dirname(CONFIG_PATH)
    if directory and not os.path.isdir(directory):
        os.makedirs(directory)
    temp_path = CONFIG_PATH + ".tmp"
    with open(temp_path, "w", encoding="utf-8") as handle:
        json.dump(config, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
    try:
        os.chmod(temp_path, 0o600)
    except OSError:
        pass
    os.replace(temp_path, CONFIG_PATH)
    try:
        os.chmod(CONFIG_PATH, 0o600)
    except OSError:
        pass


def get_api_key(config):
    env_key = os.environ.get("DEEPSEEK_API_KEY", "").strip()
    if env_key:
        return env_key
    return str((config or {}).get("api_key") or "").strip()


def get_model(config):
    model = str((config or {}).get("model") or DEFAULT_MODEL).strip()
    return model if model in MODEL_IDS else DEFAULT_MODEL


def mask_key(key):
    if not key:
        return ""
    return "…" + key[-4:] if len(key) > 4 else "…"


def model_name(model_id):
    for item in MODELS:
        if item["id"] == model_id:
            return item["name"]
    return model_id


def public_settings(config=None):
    cfg = config if config is not None else read_config()
    key = get_api_key(cfg)
    model = get_model(cfg)
    return {
        "provider": "deepseek",
        "base_url": BASE_URL,
        "model": model,
        "model_name": model_name(model),
        "models": MODELS,
        "has_key": bool(key),
        "key_hint": mask_key(key),
    }


class ApiFailure(Exception):
    def __init__(self, status, message, code="api_error"):
        Exception.__init__(self, message)
        self.status = status
        self.message = message
        self.code = code


def parse_upstream_error(raw_text):
    try:
        data = json.loads(raw_text)
        message = data.get("error", {}).get("message") or data.get("message")
        if message:
            return str(message)
    except (ValueError, AttributeError):
        pass
    clean = str(raw_text or "").strip().replace("\r", " ").replace("\n", " ")
    return clean[:300] or "DeepSeek 接口返回了未知错误"


def deepseek_models(api_key):
    request = urllib.request.Request(
        BASE_URL + "/models",
        headers={
            "Authorization": "Bearer " + api_key,
            "Accept": "application/json",
            "User-Agent": "ContractCompass/1.1",
        },
        method="GET",
    )
    try:
        with urllib.request.urlopen(request, timeout=25) as response:
            data = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        raw = ""
        try:
            raw = error.read().decode("utf-8", "replace")
        except Exception:
            pass
        message = parse_upstream_error(raw)
        if error.code in (401, 403):
            raise ApiFailure(400, "DeepSeek API Key 无效或已过期，请检查 AI 设置。", "invalid_key")
        if error.code == 429:
            raise ApiFailure(400, "DeepSeek 接口请求过于频繁，请稍后再试。", "rate_limit")
        raise ApiFailure(400, "DeepSeek 连接测试失败：%s" % message, "upstream_error")
    except Exception as error:
        raise ApiFailure(400, "无法连接 DeepSeek 接口：%s" % str(error), "network_error")
    if not isinstance(data, dict) or not isinstance(data.get("data"), list):
        raise ApiFailure(400, "DeepSeek 返回的模型列表格式异常。", "bad_response")
    return data


def deepseek_chat(api_key, payload):
    request = urllib.request.Request(
        BASE_URL + "/chat/completions",
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={
            "Authorization": "Bearer " + api_key,
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "ContractCompass/1.1",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            raw = response.read().decode("utf-8")
    except urllib.error.HTTPError as error:
        raw = ""
        try:
            raw = error.read().decode("utf-8", "replace")
        except Exception:
            pass
        message = parse_upstream_error(raw)
        if error.code in (401, 403):
            raise ApiFailure(502, "DeepSeek API Key 无效或已过期，请在 AI 设置中更新。", "invalid_key")
        if error.code == 402:
            raise ApiFailure(502, "DeepSeek 账户余额或额度不足。", "insufficient_balance")
        if error.code == 429:
            raise ApiFailure(502, "DeepSeek 接口请求过于频繁，请稍后再试。", "rate_limit")
        if error.code == 400:
            raise ApiFailure(502, "DeepSeek 接口拒绝了本次请求：%s" % message, "bad_request")
        raise ApiFailure(502, "DeepSeek 接口暂时不可用（HTTP %s）。" % error.code, "upstream_error")
    except ApiFailure:
        raise
    except Exception as error:
        raise ApiFailure(502, "无法连接 DeepSeek 接口：%s" % str(error), "network_error")

    try:
        data = json.loads(raw)
    except ValueError:
        raise ApiFailure(502, "DeepSeek 返回了无法解析的响应。", "bad_response")
    choices = data.get("choices") if isinstance(data, dict) else None
    if not choices or not isinstance(choices, list):
        raise ApiFailure(502, "DeepSeek 没有返回可用回答。", "empty_response")
    first = choices[0] if isinstance(choices[0], dict) else {}
    message = first.get("message") if isinstance(first.get("message"), dict) else {}
    content = message.get("content")
    if content is None:
        content = ""
    # 只回传回答正文，不回传模型的内部推理内容。
    return {
        "id": data.get("id", ""),
        "object": data.get("object", "chat.completion"),
        "model": data.get("model", payload.get("model", "")),
        "choices": [{
            "index": first.get("index", 0),
            "message": {"role": "assistant", "content": content},
            "finish_reason": first.get("finish_reason", ""),
        }],
        "usage": data.get("usage", {}),
    }


def require_local_request(handler):
    host = (handler.headers.get("Host") or "").strip().lower()
    if host:
        host_name = (urllib.parse.urlsplit("//" + host).hostname or "").lower()
        if host_name not in ("127.0.0.1", "localhost", "::1"):
            raise ApiFailure(403, "仅允许本机页面访问 AI 服务。", "forbidden_host")
    origin = handler.headers.get("Origin")
    if origin:
        parsed = urllib.parse.urlparse(origin)
        if parsed.hostname not in ("127.0.0.1", "localhost", "::1"):
            raise ApiFailure(403, "仅允许本机页面访问 AI 服务。", "forbidden_origin")


def parse_json_body(handler):
    content_type = (handler.headers.get("Content-Type") or "").lower()
    if "application/json" not in content_type:
        raise ApiFailure(415, "API 请求必须使用 application/json。", "unsupported_media_type")
    length_header = handler.headers.get("Content-Length", "0") or "0"
    try:
        length = int(length_header)
    except ValueError:
        raise ApiFailure(400, "请求体长度无效。", "bad_request")
    if length < 0 or length > MAX_BODY_BYTES:
        raise ApiFailure(413, "请求体过大，请缩短问题的上下文。", "too_large")
    raw = handler.rfile.read(length) if length else b"{}"
    try:
        data = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise ApiFailure(400, "请求体不是有效的 JSON。", "bad_request")
    if not isinstance(data, dict):
        raise ApiFailure(400, "请求体必须是 JSON 对象。", "bad_request")
    return data


def validate_chat_request(data):
    messages = data.get("messages")
    if not isinstance(messages, list) or not messages or len(messages) > 20:
        raise ApiFailure(400, "messages 必须是非空的数组（最多 20 条）。", "bad_request")
    clean_messages = []
    total_chars = 0
    for item in messages:
        if not isinstance(item, dict):
            raise ApiFailure(400, "messages 中存在无效项。", "bad_request")
        role = item.get("role")
        content = item.get("content")
        if role not in ("system", "user", "assistant") or not isinstance(content, str):
            raise ApiFailure(400, "messages 的角色或内容无效。", "bad_request")
        total_chars += len(content)
        clean_messages.append({"role": role, "content": content})
    if total_chars > 1800000:
        raise ApiFailure(413, "发送给模型的内容过长。", "too_large")

    config = read_config()
    payload = {
        "model": get_model(config),
        "messages": clean_messages,
        "stream": False,
        "temperature": 0,
        "max_tokens": 800,
        "reasoning_effort": "low",
    }
    try:
        max_tokens = int(data.get("max_tokens", 800))
        if 1 <= max_tokens <= 4096:
            payload["max_tokens"] = max_tokens
    except (TypeError, ValueError):
        pass
    try:
        temperature = float(data.get("temperature", 0))
        if 0 <= temperature <= 1.5:
            payload["temperature"] = temperature
    except (TypeError, ValueError):
        pass
    effort = data.get("reasoning_effort", "low")
    if effort not in ("low", "high", "max"):
        raise ApiFailure(400, "reasoning_effort 无效。", "bad_request")
    payload["reasoning_effort"] = effort
    response_format = data.get("response_format")
    if isinstance(response_format, dict) and response_format.get("type") == "json_object":
        payload["response_format"] = {"type": "json_object"}
    return payload


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        kwargs["directory"] = ROOT
        SimpleHTTPRequestHandler.__init__(self, *args, **kwargs)

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        if self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-store")
        SimpleHTTPRequestHandler.end_headers(self)

    def send_json(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_api_error(self, error):
        self.send_json({"error": {"message": error.message, "code": error.code}}, error.status)

    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        try:
            if path.startswith("/api/"):
                require_local_request(self)
            if path == "/api/health":
                self.send_json({"ok": True, "api": public_settings()})
                return
            if path == "/api/settings":
                self.send_json({"ok": True, "api": public_settings()})
                return
            if path.startswith("/api/"):
                raise ApiFailure(404, "接口不存在。", "not_found")
            SimpleHTTPRequestHandler.do_GET(self)
        except ApiFailure as error:
            self.send_api_error(error)
        except Exception:
            # 静态文件异常不应拖垮服务。
            try:
                self.send_api_error(ApiFailure(500, "本地服务内部错误。", "server_error"))
            except Exception:
                pass

    def do_POST(self):
        path = urllib.parse.urlparse(self.path).path
        try:
            if path.startswith("/api/"):
                require_local_request(self)
            if path == "/api/chat":
                data = parse_json_body(self)
                payload = validate_chat_request(data)
                key = get_api_key(read_config())
                if not key:
                    raise ApiFailure(503, "尚未配置 DeepSeek API Key，请点击右上角 AI 状态进行设置。", "not_configured")
                result = deepseek_chat(key, payload)
                self.send_json(result)
                return
            if path == "/api/settings":
                data = parse_json_body(self)
                result = self.update_settings(data)
                self.send_json({"ok": True, "api": result})
                return
            raise ApiFailure(404, "接口不存在。", "not_found")
        except ApiFailure as error:
            self.send_api_error(error)
        except Exception:
            try:
                self.send_api_error(ApiFailure(500, "本地服务内部错误。", "server_error"))
            except Exception:
                pass

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Allow", "GET, POST, OPTIONS")
        self.end_headers()

    def update_settings(self, data):
        config = read_config()
        old_key = get_api_key(config)
        model = str(data.get("model") or get_model(config)).strip()
        if model not in MODEL_IDS:
            raise ApiFailure(400, "不支持的模型：%s" % model, "bad_model")

        if data.get("clear_key"):
            config.pop("api_key", None)
            config["provider"] = "deepseek"
            config["model"] = model
            write_config(config)
            return public_settings(config)

        new_key = str(data.get("api_key") or "").strip()
        if new_key and not new_key.startswith("sk-"):
            raise ApiFailure(400, "DeepSeek 官方 API Key 通常以 sk- 开头，请检查后重试。", "invalid_key")
        candidate_key = new_key or old_key
        if not candidate_key:
            raise ApiFailure(400, "请填写 DeepSeek API Key。", "missing_key")

        # 先验证 Key 再保存，避免把无效密钥写进配置。
        deepseek_models(candidate_key)

        config["provider"] = "deepseek"
        config["model"] = model
        if new_key:
            config["api_key"] = new_key
        write_config(config)
        return public_settings(config)

    def log_message(self, fmt, *args):
        # 不记录请求正文、Authorization 或 API Key。
        sys.stderr.write("[%s] %s\n" % (self.address_string(), fmt % args))


def find_server(start_port):
    last_error = None
    for port in range(start_port, start_port + 30):
        try:
            server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
            return server, port
        except OSError as error:
            last_error = error
    raise RuntimeError("没有可用端口：%s" % last_error)


def main():
    parser = argparse.ArgumentParser(description="Contract Compass local server")
    parser.add_argument("--port", type=int, default=8765, help="起始端口，默认 8765")
    parser.add_argument("--open", action="store_true", help="启动后用默认浏览器打开页面")
    args = parser.parse_args()

    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

    server, port = find_server(args.port)
    url = "http://127.0.0.1:%d/" % port
    settings = public_settings()
    print("契约罗盘本地服务已启动：%s" % url, flush=True)
    print("AI：%s（%s）" % ("已配置" if settings["has_key"] else "未配置，当前为本地规则模式", settings["model_name"]), flush=True)
    print("按 Ctrl+C 停止服务。", flush=True)
    if args.open:
        threading.Thread(target=lambda: webbrowser.open(url), daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n正在停止服务…")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
