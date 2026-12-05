#!/usr/bin/env python3
"""CI: yerel LiveKit GELİŞTİRME sunucusu (--dev, anahtar devkey/secret) için erişim belirteci (HS256 JWT).
Yalnız standart kütüphane. Kullanım: lk_dev_token.py <api_key> <api_secret> <oda> <kimlik>
"""
import base64
import hashlib
import hmac
import json
import sys
import time


def b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


key, secret, room, identity = sys.argv[1:5]
now = int(time.time())
claims = {
    "iss": key, "sub": identity, "name": identity, "nbf": now - 10, "exp": now + 3 * 3600,
    "video": {"roomJoin": True, "room": room, "canPublish": True, "canSubscribe": True},
}
head = b64(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
body = b64(json.dumps(claims, separators=(",", ":")).encode())
sig = b64(hmac.new(secret.encode(), f"{head}.{body}".encode(), hashlib.sha256).digest())
print(f"{head}.{body}.{sig}")
