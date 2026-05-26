# Python instagrapi bridge for Node.js side.
# Node tarafindaki pythonBridge.js bunu spawn eder, JSON stdin yollar,
# JSON stdout bekler. Hata cikisi exit_code != 0 ve stderr ile gelir.
#
# Komut formati (stdin, tek satir JSON ya da multi-line):
#   {
#     "action": "bio" | "full_name" | "username" | "link" | "link_and_bio"
#               | "change_pic" | "set_public" | "account_info"
#               | "ping" | "totp",
#     "username": "...",
#     "password": "...",       # bazi actionlar icin gerekli
#     "totp_secret": "...",    # 2FA varsa
#     "proxy": "http://...",   # optional
#     "session_path": "C:\\...\\_instagrapi_session.json",  # session cache
#     "log_prefix": "[username]",
#     # action-spesifik:
#     "bio": "...",
#     "full_name": "...",
#     "new_username": "...",
#     "link": "https://...",
#     "photo_path": "C:\\..."
#   }
#
# Cikti (stdout, tek satir JSON):
#   { "ok": true, "result": {...} }
#   { "ok": false, "error": "...", "type": "BadPassword|Challenge|TwoFactor|..." }

from __future__ import annotations

import json
import os
import sys
import time
import traceback
from urllib.parse import urlparse


def _eprint(*args, **kwargs):
    print(*args, file=sys.stderr, **kwargs)
    try:
        sys.stderr.flush()
    except Exception:
        pass


def _read_payload() -> dict:
    raw = sys.stdin.read()
    if not raw or not raw.strip():
        raise ValueError("Bos stdin")
    return json.loads(raw)


def _emit(payload: dict) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False))
    sys.stdout.write("\n")
    try:
        sys.stdout.flush()
    except Exception:
        pass


def _normalize_url(url: str) -> str:
    if not url:
        return ""
    u = str(url).strip().split("#")[0].strip()
    if not u:
        return ""
    if not (u.lower().startswith("http://") or u.lower().startswith("https://")):
        u = "https://" + u
    return u


def _classify_error(exc: BaseException) -> str:
    name = type(exc).__name__
    msg = str(exc).lower()
    if "twofactor" in name.lower() or "two_factor" in msg:
        return "TwoFactor"
    if "badpassword" in name.lower() or "bad_password" in msg or "incorrect" in msg:
        return "BadPassword"
    if "challenge" in name.lower() or "challenge_required" in msg or "checkpoint" in msg:
        return "Challenge"
    if "loginrequired" in name.lower() or "login_required" in msg:
        return "LoginRequired"
    if "ratelimit" in name.lower() or "rate" in msg:
        return "RateLimit"
    return name or "Unknown"


def _deterministic_device(username: str) -> dict:
    """Username'den deterministik mobile device fingerprint uret.
    IG, ayni hesap icin ayni cihaz uzerinden gelen istekleri 'guvenli' kabul eder.
    Her cagrida random degil → ilk login bile daha az supheli."""
    import hashlib, uuid as _uuid

    seed = hashlib.sha256(username.encode("utf-8")).digest()

    def _seg(i: int, length: int) -> str:
        return seed[i:i + length].hex()

    android_versions = [
        ("28/9.0", "9.0"),
        ("29/10.0", "10.0"),
        ("30/11.0", "11.0"),
        ("31/12.0", "12.0"),
        ("33/13.0", "13.0"),
    ]
    av = android_versions[seed[0] % len(android_versions)]
    devices = [
        ("samsung", "SM-G973F", "beyond1", "samsungexynos9820"),
        ("samsung", "SM-G991B", "o1s",     "exynos2100"),
        ("samsung", "SM-A515F", "a51",     "samsungexynos9611"),
        ("xiaomi",  "Redmi Note 9 Pro", "joyeuse", "qcom"),
        ("OnePlus", "GM1913", "OnePlus7Pro", "qcom"),
        ("HUAWEI",  "VOG-L29", "HWVOG", "kirin980"),
    ]
    d = devices[seed[1] % len(devices)]
    dpi = ["320dpi", "420dpi", "480dpi", "560dpi"][seed[2] % 4]
    resolution = ["1080x1920", "1080x2340", "1440x2960", "1080x2400"][seed[3] % 4]

    # Stable UUIDs (her cagrida ayni)
    def _uuid_from(prefix: bytes) -> str:
        h = hashlib.md5(prefix + seed).hexdigest()
        return f"{h[0:8]}-{h[8:12]}-{h[12:16]}-{h[16:20]}-{h[20:32]}"

    return {
        "app_version": "269.0.0.18.75",
        "android_version": int(av[0].split("/")[0]),
        "android_release": av[1],
        "dpi": dpi,
        "resolution": resolution,
        "manufacturer": d[0],
        "device": d[2],
        "model": d[1],
        "cpu": d[3],
        "version_code": "314665256",
        "phone_id": _uuid_from(b"phone_id_"),
        "uuid": _uuid_from(b"uuid_"),
        "client_session_id": _uuid_from(b"sess_"),
        "advertising_id": _uuid_from(b"ad_"),
        "device_id": "android-" + _seg(4, 8),
    }


def _build_client(payload: dict):
    from instagrapi import Client  # type: ignore

    cl = Client()
    try:
        cl.set_locale("en_US")
    except Exception:
        pass
    try:
        cl.set_timezone_offset(0)
    except Exception:
        pass

    # Username-deterministik mobile device fingerprint (IG bot detection azaltir)
    username = payload.get("username") or ""
    if username:
        try:
            dev = _deterministic_device(username)
            # instagrapi v2: set_device kabul ettigi alt-set sadece device_settings
            device_settings = {
                "app_version": dev["app_version"],
                "android_version": dev["android_version"],
                "android_release": dev["android_release"],
                "dpi": dev["dpi"],
                "resolution": dev["resolution"],
                "manufacturer": dev["manufacturer"],
                "device": dev["device"],
                "model": dev["model"],
                "cpu": dev["cpu"],
                "version_code": dev["version_code"],
            }
            if hasattr(cl, "set_device"):
                try:
                    cl.set_device(device_settings)
                except Exception:
                    pass
            # UUIDs ve user-agent
            for k in ("phone_id", "uuid", "client_session_id", "advertising_id", "device_id"):
                if hasattr(cl, "set_uuids") and k in dev:
                    pass  # set_uuids alttaki gibi
            if hasattr(cl, "set_uuids"):
                try:
                    cl.set_uuids({
                        "phone_id": dev["phone_id"],
                        "uuid": dev["uuid"],
                        "client_session_id": dev["client_session_id"],
                        "advertising_id": dev["advertising_id"],
                        "android_device_id": dev["device_id"],
                    })
                except Exception:
                    pass
            # User-agent: instagrapi otomatik generate eder set_device sonrasi
            try:
                ua = (
                    f"Instagram {dev['app_version']} Android "
                    f"({dev['android_version']}/{dev['android_release']}; "
                    f"{dev['dpi']}; {dev['resolution']}; "
                    f"{dev['manufacturer']}; {dev['model']}; {dev['device']}; "
                    f"{dev['cpu']}; en_US; {dev['version_code']})"
                )
                cl.set_user_agent(ua)
            except Exception:
                pass
        except Exception as e:
            _eprint(f"[device] fingerprint hata: {e}")

    proxy = payload.get("proxy")
    if proxy:
        try:
            if isinstance(proxy, dict):
                host = proxy.get("host")
                port = proxy.get("port")
                user = proxy.get("username")
                pwd = proxy.get("password")
                if proxy.get("server"):
                    cl.set_proxy(proxy["server"])
                elif host and port:
                    auth = f"{user}:{pwd}@" if user and pwd else ""
                    cl.set_proxy(f"http://{auth}{host}:{port}")
            else:
                cl.set_proxy(str(proxy))
        except Exception as e:
            _eprint(f"[proxy] hata: {e}")
    return cl


def _try_load_session(cl, session_path: str) -> bool:
    if not session_path or not os.path.exists(session_path):
        return False
    try:
        cl.load_settings(session_path)
        # Hizli ping: cl.account_info getirmiyorsa restore basarisiz
        cl.account_info()
        return True
    except Exception:
        return False


def _save_session(cl, session_path: str) -> None:
    if not session_path:
        return
    try:
        os.makedirs(os.path.dirname(session_path), exist_ok=True)
        cl.dump_settings(session_path)
    except Exception as e:
        _eprint(f"[session] kayit hatasi: {e}")


def _login(cl, payload: dict) -> str:
    """Session restore -> direct login. Returns 'session' or 'password'."""
    session_path = payload.get("session_path") or ""
    username = payload["username"]
    password = payload.get("password") or ""
    totp_secret = payload.get("totp_secret") or ""

    # 1) Session restore
    if _try_load_session(cl, session_path):
        return "session"

    # 2) Direct username/password (+ TOTP)
    if not password:
        raise RuntimeError("password yok")

    code = ""
    if totp_secret:
        try:
            code = cl.totp_generate_code(totp_secret)
        except Exception:
            # pyotp fallback
            try:
                import pyotp  # type: ignore
                code = pyotp.TOTP(totp_secret).now()
            except Exception:
                code = ""

    if code:
        cl.login(username, password, verification_code=code)
    else:
        cl.login(username, password)

    _save_session(cl, session_path)
    return "password"


def _strip_existing_bio_links(cl, log_prefix: str = "") -> bool:
    """Mevcut bio_link kayitlarini API ile temizle. instagram_gui.py mantigi."""
    for attempt in range(5):
        try:
            info = cl.private_request(
                "accounts/current_user/?edit=true", with_signature=False
            )
            user = (info or {}).get("user") or {}
            links = user.get("bio_links") or []
        except Exception as e:
            _eprint(f"{log_prefix} bio_links okuma hatasi: {e}")
            return False
        if not links:
            return True
        ids = []
        for L in links:
            lid = L.get("link_id") or L.get("id")
            try:
                ids.append(int(lid))
            except Exception:
                pass
        if not ids:
            return True
        try:
            cl.private_request(
                "accounts/remove_bio_links/",
                data={"link_ids": ids},
                with_signature=True,
            )
        except Exception as e:
            _eprint(f"{log_prefix} remove_bio_links hatasi: {e}")
            return False
        time.sleep(0.8 + (attempt * 0.2))
    return False


def _apply_link_and_bio(cl, log_prefix: str, raw_link: str, raw_bio: str):
    link = _normalize_url(raw_link)
    bio = (raw_bio or "").strip()
    if len(bio) > 150:
        bio = bio[:150]

    if not link:
        if bio:
            cl.account_edit(biography=bio)
        return {"link_set": False, "bio_set": bool(bio)}

    _strip_existing_bio_links(cl, log_prefix)
    time.sleep(1.2)

    # Once tek istekte
    try:
        if bio:
            cl.account_edit(biography=bio, external_url=link)
        else:
            cl.account_edit(external_url=link)
        return {"link_set": True, "bio_set": bool(bio), "combined": True}
    except Exception as e:
        _eprint(f"{log_prefix} tek istek hatasi: {e}")

    # Ayri ayri
    cl.account_edit(external_url=link)
    if bio:
        try:
            cl.account_edit(biography=bio)
        except Exception as e:
            _eprint(f"{log_prefix} bio ayri istek hatasi: {e}")
            return {"link_set": True, "bio_set": False}
    return {"link_set": True, "bio_set": bool(bio), "combined": False}


def _handle(payload: dict) -> dict:
    action = payload.get("action") or ""
    log_prefix = payload.get("log_prefix") or f"[{payload.get('username', '?')}]"

    if action == "ping":
        # Kutuphane yuklu mu, hizli check
        try:
            import instagrapi  # noqa: F401  # type: ignore
            ver = getattr(__import__("instagrapi"), "__version__", "?")
            return {"ok": True, "result": {"instagrapi": ver}}
        except Exception as e:
            return {"ok": False, "error": f"instagrapi import hatasi: {e}", "type": "ImportError"}

    if action == "totp":
        # Sadece TOTP kodu uret (login yok)
        secret = payload.get("totp_secret") or ""
        if not secret:
            return {"ok": False, "error": "totp_secret yok", "type": "BadArg"}
        try:
            try:
                from instagrapi import Client  # type: ignore
                cl = Client()
                code = cl.totp_generate_code(secret)
            except Exception:
                import pyotp  # type: ignore
                code = pyotp.TOTP(secret).now()
            return {"ok": True, "result": {"code": code}}
        except Exception as e:
            return {"ok": False, "error": str(e), "type": _classify_error(e)}

    cl = _build_client(payload)
    try:
        source = _login(cl, payload)
    except Exception as e:
        tb = traceback.format_exc(limit=2)
        _eprint(f"{log_prefix} LOGIN hata: {e}\n{tb}")
        return {"ok": False, "error": str(e), "type": _classify_error(e), "stage": "login"}

    try:
        if action == "bio":
            text = (payload.get("bio") or "").strip()
            if len(text) > 150:
                text = text[:150]
            cl.account_edit(biography=text)
            return {"ok": True, "result": {"bio": text, "source": source}}

        if action == "full_name":
            name = payload.get("full_name") or ""
            cl.account_edit(first_name=name)
            return {"ok": True, "result": {"full_name": name, "source": source}}

        if action == "username":
            new_username = payload.get("new_username") or ""
            if not new_username:
                return {"ok": False, "error": "new_username bos", "type": "BadArg"}
            cl.account_edit(username=new_username)
            return {"ok": True, "result": {"new_username": new_username, "source": source}}

        if action == "link":
            link = _normalize_url(payload.get("link") or "")
            if not link:
                return {"ok": False, "error": "link bos", "type": "BadArg"}
            _strip_existing_bio_links(cl, log_prefix)
            time.sleep(1.0)
            cl.account_edit(external_url=link)
            return {"ok": True, "result": {"link": link, "source": source}}

        if action == "link_and_bio":
            link = payload.get("link") or ""
            bio = payload.get("bio") or ""
            r = _apply_link_and_bio(cl, log_prefix, link, bio)
            r["source"] = source
            return {"ok": True, "result": r}

        if action == "change_pic":
            photo = payload.get("photo_path") or ""
            if not photo or not os.path.exists(photo):
                return {"ok": False, "error": f"foto yok: {photo}", "type": "BadArg"}
            cl.account_change_picture(photo)
            return {"ok": True, "result": {"photo": photo, "source": source}}

        if action == "set_public":
            info = cl.account_info()
            is_private = getattr(info, "is_private", False)
            if is_private:
                cl.account_set_public()
                return {"ok": True, "result": {"changed": True, "was_private": True}}
            return {"ok": True, "result": {"changed": False, "was_private": False}}

        if action == "account_info":
            info = cl.account_info()
            return {
                "ok": True,
                "result": {
                    "pk": getattr(info, "pk", None),
                    "username": getattr(info, "username", None),
                    "full_name": getattr(info, "full_name", None),
                    "biography": getattr(info, "biography", None),
                    "external_url": getattr(info, "external_url", None),
                    "is_private": getattr(info, "is_private", None),
                    "source": source,
                },
            }

        if action == "multi":
            # Tek login + birden fazla aksiyon (Python instagram_gui.py akışı).
            # tasks = [ { "action": "change_pic", "photo_path": "..." }, ... ]
            tasks = payload.get("tasks") or []
            results = []
            for t in tasks:
                sub = (t or {}).get("action") or ""
                try:
                    if sub == "change_pic":
                        photo = t.get("photo_path") or ""
                        if not photo or not os.path.exists(photo):
                            results.append({"action": sub, "ok": False, "error": "foto yok"})
                            continue
                        cl.account_change_picture(photo)
                        results.append({"action": sub, "ok": True})

                    elif sub == "link_and_bio":
                        r = _apply_link_and_bio(cl, log_prefix, t.get("link") or "", t.get("bio") or "")
                        results.append({"action": sub, "ok": True, "result": r})

                    elif sub == "bio":
                        text = (t.get("bio") or "").strip()[:150]
                        cl.account_edit(biography=text)
                        results.append({"action": sub, "ok": True})

                    elif sub == "link":
                        link = _normalize_url(t.get("link") or "")
                        if not link:
                            results.append({"action": sub, "ok": False, "error": "link bos"})
                            continue
                        _strip_existing_bio_links(cl, log_prefix)
                        time.sleep(0.8)
                        cl.account_edit(external_url=link)
                        results.append({"action": sub, "ok": True})

                    elif sub == "full_name":
                        cl.account_edit(first_name=t.get("full_name") or "")
                        results.append({"action": sub, "ok": True})

                    elif sub == "username":
                        new_u = t.get("new_username") or ""
                        if not new_u:
                            results.append({"action": sub, "ok": False, "error": "new_username bos"})
                            continue
                        cl.account_edit(username=new_u)
                        results.append({"action": sub, "ok": True})

                    elif sub == "set_public":
                        info = cl.account_info()
                        if getattr(info, "is_private", False):
                            cl.account_set_public()
                            results.append({"action": sub, "ok": True, "changed": True})
                        else:
                            results.append({"action": sub, "ok": True, "changed": False})

                    elif sub == "clear_bio_links":
                        cleared = _strip_existing_bio_links(cl, log_prefix)
                        results.append({"action": sub, "ok": bool(cleared), "cleared": bool(cleared)})

                    else:
                        results.append({"action": sub, "ok": False, "error": f"bilinmeyen: {sub}"})
                except Exception as e:
                    _eprint(f"{log_prefix} multi[{sub}] hata: {e}")
                    results.append({"action": sub, "ok": False, "error": str(e), "type": _classify_error(e)})
                # actions arası küçük gecikme
                time.sleep(0.4)

            ok_count = sum(1 for r in results if r.get("ok"))
            return {
                "ok": ok_count > 0 or len(tasks) == 0,
                "result": {"source": source, "tasks": results, "ok_count": ok_count, "total": len(tasks)},
            }

        return {"ok": False, "error": f"Bilinmeyen action: {action}", "type": "BadArg"}
    except Exception as e:
        tb = traceback.format_exc(limit=2)
        _eprint(f"{log_prefix} {action} hata: {e}\n{tb}")
        return {"ok": False, "error": str(e), "type": _classify_error(e), "stage": "action"}


def main():
    try:
        payload = _read_payload()
    except Exception as e:
        _emit({"ok": False, "error": f"Payload okuma hatasi: {e}", "type": "BadInput"})
        sys.exit(2)
    try:
        res = _handle(payload)
        _emit(res)
        sys.exit(0 if res.get("ok") else 1)
    except SystemExit:
        raise
    except Exception as e:
        _emit({"ok": False, "error": f"Beklenmedik: {e}", "type": "Unhandled"})
        sys.exit(3)


if __name__ == "__main__":
    main()
