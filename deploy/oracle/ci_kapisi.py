#!/usr/bin/env python3
"""Test kapısı: verilen commit'in GitHub Actions testlerinin TAMAMI başarılı mı? (update.sh ve install.sh çağırır)

Kullanım: ci_kapisi.py <commit> <owner/repo> [dal]      Anahtar (varsa): CI_TOKEN ortam değişkeni ("Actions: Read" izni).
Çıkış:    0 = tamamı başarılı · 10 = testler sürüyor / henüz başlamadı · 11 = test başarısız ya da eksik · 12 = GitHub'dan öğrenilemedi
Yalnız 0 kurulum izni demektir; beklenmeyen her durum (ağ, yetki, bozuk yanıt, başka commit) kurulumu DURDURUR.

Kural: ana dala ait (push / elle başlatma) kayıtlar sayılır; çekme isteği kayıtları sayılmaz, çünkü onlar bu commit'i değil birleştirme
önizlemesini sınar. REQUIRED'daki iş akışları mutlaka bulunmalı, içlerindeki adı yazılı işler çalışmış ve başarılı olmalıdır.
Bu commit için çalışan diğer iş akışları da (panel, ses motoru, APK…) başarısız ya da sürüyor olmamalıdır.
"""
import http.client
import json
import os
import re
import sys
import urllib.error
import urllib.request

API = os.environ.get('TRLIVE_GITHUB_API', 'https://api.github.com')
TIMEOUT = float(os.environ.get('TRLIVE_CI_TIMEOUT', '20'))
# Buradaki bir iş akışının ya da işin adı değişecekse önce yeni ad da kabul edilen bir sürüm kurulmalıdır; yoksa sunucudaki kapı eski
# adı arar ve hiçbir yeni sürümü kurmaz (test: backend/test/deploy_ci_gate.test.js iki tarafın uyuştuğunu denetler).
REQUIRED = {'backend.yml': ('unit', 'e2e'), 'mobile.yml': ('analyze', 'dependencies')}
NOT_TESTS = {'db_tasi.yml', 'imza_anahtari.yml', 'zip_ile_guncelle.yml'}   # test değil, elle başlatılan işlem
OK, WAIT, FAILED, UNKNOWN = 0, 10, 11, 12


class Stop(Exception):
    def __init__(self, code, why):
        super().__init__(why)
        self.code, self.why = code, why


def get(path):
    """Önce anahtarla, yetki verilmezse anahtarsız dener (depo açıksa yeter)."""
    token, err = os.environ.get('CI_TOKEN', '').strip(), None
    for auth in ([token] if token else []) + ['']:
        req = urllib.request.Request(API + path, headers={'Accept': 'application/vnd.github+json', 'User-Agent': 'trlive-update'})
        if auth:
            req.add_unredirected_header('Authorization', 'Bearer ' + auth)
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
                return json.loads(r.read(20_000_000))
        except urllib.error.HTTPError as e:
            err = Stop(UNKNOWN, 'GitHub test sonuçlarını vermedi (HTTP %d)%s' % (e.code, {
                401: '; erişim anahtarı geçersiz ya da süresi dolmuş', 403: '; anahtara "Actions: Read" izni verin ya da istek sınırı dolmuş',
                404: '; depo gizliyse anahtara "Actions: Read" izni verin', 429: '; istek sınırı dolmuş'}.get(e.code, '')))
            if e.code not in (401, 403, 404):
                break
        except ValueError:
            err = Stop(UNKNOWN, 'GitHub\'dan gelen test yanıtı okunamadı')
        except (OSError, http.client.HTTPException) as e:
            err = Stop(UNKNOWN, 'GitHub test sonuçlarına ulaşılamadı (%s)' % type(e).__name__)
            break
    raise err


def listing(path, key):
    sep = '&' if '?' in path else '?'
    d = get(path + sep + 'per_page=100')
    rows = d[key]
    if int(d['total_count']) != len(rows):
        raise Stop(UNKNOWN, 'GitHub test listesi eksik geldi')
    return rows


def judge(name, x):
    if x['status'] != 'completed':
        raise Stop(WAIT, '%s sürüyor' % name)
    if x['conclusion'] != 'success':
        raise Stop(FAILED, '%s başarılı değil (%s)' % (name, x['conclusion']))


def check(sha, repo, branch):
    if not re.fullmatch(r'[0-9a-f]{40}', sha) or not re.fullmatch(r'[\w.-]+/[\w.-]+', repo):
        raise Stop(UNKNOWN, 'commit ya da depo adı geçersiz')
    latest = {}
    for r in listing('/repos/%s/actions/runs?head_sha=%s' % (repo, sha), 'workflow_runs'):
        if r['head_sha'] != sha:
            raise Stop(UNKNOWN, 'GitHub başka bir commit\'in sonucunu döndürdü (%s)' % str(r['head_sha'])[:7])
        path = r['path'].split('@')[0]
        name = path.rsplit('/', 1)[-1]
        if not path.startswith('.github/workflows/') or name in NOT_TESTS:
            continue
        if r['event'] not in ('push', 'workflow_dispatch') or r['head_branch'] != branch:
            continue
        if name not in latest or r['run_number'] > latest[name]['run_number']:
            latest[name] = r
    # Önce kesin başarısızlık söylenir: biri düştüyse diğerlerinin bitmesi beklenmez.
    for want in (FAILED, WAIT):
        for name, r in sorted(latest.items()):
            try:
                if name in REQUIRED or r['conclusion'] != 'skipped':
                    judge(name, r)
            except Stop as s:
                if s.code == want:
                    raise
    missing = [n for n in REQUIRED if n not in latest]
    if missing:
        raise Stop(WAIT, 'bu sürüm için test kaydı yok: %s' % ', '.join(missing))
    for name, jobs in REQUIRED.items():
        rows = listing('/repos/%s/actions/runs/%d/jobs' % (repo, latest[name]['id']), 'jobs')
        for want in jobs:
            mine = [j for j in rows if j['name'] == want or j['name'].startswith(want + ' (')]
            if not mine:
                raise Stop(FAILED, 'eksik test: %s içinde "%s" işi çalışmamış' % (name, want))
            for j in mine:
                if j['head_sha'] != sha:
                    raise Stop(UNKNOWN, '"%s" işi başka bir commit\'i sınamış' % want)
                judge('%s › %s' % (name, j['name']), j)


def main(argv):
    try:
        check(argv[1], argv[2], argv[3] if len(argv) > 3 else 'main')
    except Stop as s:
        print(s.why)
        return s.code
    except (KeyError, TypeError, ValueError, AttributeError, IndexError):
        print('GitHub test yanıtı beklenen biçimde değil')
        return UNKNOWN
    print('bütün testler başarılı')
    return OK


if __name__ == '__main__':
    sys.exit(main(sys.argv))
