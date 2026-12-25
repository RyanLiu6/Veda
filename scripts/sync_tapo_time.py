# Sanitized copy of the Nexus Tapo ONVIF clock sync script.
# Camera addresses and secret keys live in /config/scripts/tapo_cameras.json;
# see configuration/tapo_cameras.example.json and README.
#!/usr/bin/env python3
"""Sync local Tapo C120 camera clocks via ONVIF SetSystemDateAndTime."""
import base64
import datetime
import hashlib
import json
import os
import sys
import urllib.request
from xml.sax.saxutils import escape
from zoneinfo import ZoneInfo

SECRETS_PATH = "/config/secrets.yaml"
CAMERAS_PATH = "/config/scripts/tapo_cameras.json"
DEFAULT_TIMEZONE = "UTC"


def load_camera_config(path):
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError) as exc:
        raise RuntimeError(f"Could not read {path}: {exc}") from exc
    cameras = data.get("cameras") if isinstance(data, dict) else None
    if not isinstance(cameras, list) or not cameras:
        raise RuntimeError(f"{path}: 'cameras' must be a non-empty list")
    entries = []
    for index, camera in enumerate(cameras):
        if not isinstance(camera, dict):
            raise RuntimeError(f"{path}: camera #{index + 1} must be an object")
        ip = camera.get("ip")
        user_key = camera.get("user_secret")
        pass_key = camera.get("pass_secret")
        if not all(isinstance(v, str) and v for v in (ip, user_key, pass_key)):
            raise RuntimeError(
                f"{path}: camera #{index + 1} needs ip, user_secret and pass_secret"
            )
        entries.append((ip, user_key, pass_key))
    tz_name = data.get("timezone") or os.environ.get("TAPO_CAMERA_TZ") or DEFAULT_TIMEZONE
    try:
        timezone = ZoneInfo(tz_name)
    except Exception as exc:
        raise RuntimeError(f"{path}: invalid timezone {tz_name!r}: {exc}") from exc
    return entries, timezone


def load_secrets(path):
    out = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or ":" not in line:
                continue
            k, v = line.split(":", 1)
            out[k.strip()] = v.strip().strip('"').strip("'")
    return out


def wsse_header(user, pwd):
    nonce_bytes = os.urandom(16)
    created = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    digest = base64.b64encode(hashlib.sha1(nonce_bytes + created.encode() + pwd.encode()).digest()).decode()
    nonce_b64 = base64.b64encode(nonce_bytes).decode()
    return f"""<s:Header>
    <Security s:mustUnderstand="1" xmlns="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd">
      <UsernameToken>
        <Username>{escape(user)}</Username>
        <Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordDigest">{digest}</Password>
        <Nonce EncodingType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary">{nonce_b64}</Nonce>
        <Created xmlns="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd">{created}</Created>
      </UsernameToken>
    </Security>
  </s:Header>"""


def sync_camera(ip, user, pwd, camera_tz):
    local_now = datetime.datetime.now(camera_tz)
    utc_now = local_now.astimezone(datetime.timezone.utc)
    # Tapo's ONVIF implementation treats the signed number as the literal UTC
    # offset (PST8PDT becomes UTC+08:00). Emit -8 in PST and -7 in PDT.
    offset_hours = int(local_now.utcoffset().total_seconds() // 3600)
    tz = f"PST{offset_hours:+d}"
    dst = str(bool(local_now.dst())).lower()
    body = f"""<tds:SetSystemDateAndTime>
      <tds:DateTimeType>Manual</tds:DateTimeType>
      <tds:DaylightSavings>{dst}</tds:DaylightSavings>
      <tds:TimeZone><tt:TZ>{tz}</tt:TZ></tds:TimeZone>
      <tds:UTCDateTime>
        <tt:Time><tt:Hour>{utc_now.hour}</tt:Hour><tt:Minute>{utc_now.minute}</tt:Minute><tt:Second>{utc_now.second}</tt:Second></tt:Time>
        <tt:Date><tt:Year>{utc_now.year}</tt:Year><tt:Month>{utc_now.month}</tt:Month><tt:Day>{utc_now.day}</tt:Day></tt:Date>
      </tds:UTCDateTime>
    </tds:SetSystemDateAndTime>"""
    xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:tds="http://www.onvif.org/ver10/device/wsdl" xmlns:tt="http://www.onvif.org/ver10/schema">
  {wsse_header(user, pwd)}
  <s:Body>{body}</s:Body>
</s:Envelope>"""
    req = urllib.request.Request(
        f"http://{ip}:2020/onvif/device_service",
        data=xml.encode("utf-8"),
        headers={"Content-Type": "application/soap+xml; charset=utf-8"},
    )
    with urllib.request.urlopen(req, timeout=8) as r:
        resp = r.read().decode("utf-8", errors="ignore")
    if "Fault>" in resp or "Fault " in resp:
        raise RuntimeError(f"ONVIF SOAP Fault: {resp[:200]}")


def main():
    secrets = load_secrets(SECRETS_PATH)
    try:
        cameras, camera_tz = load_camera_config(CAMERAS_PATH)
    except RuntimeError as exc:
        print(f"Camera config error: {exc}", file=sys.stderr)
        sys.exit(1)
    errors = 0
    for ip, uk, pk in cameras:
        try:
            sync_camera(ip, secrets[uk], secrets[pk], camera_tz)
            print(f"Synced {ip}")
        except Exception as e:
            print(f"Failed syncing {ip}: {e}", file=sys.stderr)
            errors += 1
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
