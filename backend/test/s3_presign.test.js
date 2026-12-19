// Süreli imzalı R2/S3 adresi (korumalı medyanın kalıcı CDN yerine kısa süreli adrese yönlendirilmesi).
// Doğruluk: AWS'in resmî SigV4 "presigned URL" örneği (docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html),
// aynı anahtar, tarih ve 86400 sn ile birebir aynı imzayı üretmeli.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { presignGet } from '../src/infrastructure/storage/s3_sign.js';

const AWS = {
  host: 'examplebucket.s3.amazonaws.com', path: '/test.txt', region: 'us-east-1', expires: 86400,
  accessKey: 'AKIAIOSFODNN7EXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', now: new Date('2013-05-24T00:00:00Z'),
};

test('AWS resmî örneğiyle aynı imza', () => {
  const url = presignGet(AWS);
  assert.match(url, /X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404$/);
  assert.match(url, /X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request/);
});

test('süre sınırlanır: en az 1 sn, en fazla 7 gün; anahtar ya da süre değişince imza değişir', () => {
  assert.match(presignGet({ ...AWS, expires: 0.2 }), /X-Amz-Expires=1&/);
  assert.match(presignGet({ ...AWS, expires: 10 ** 9 }), /X-Amz-Expires=604800&/);
  const sig = (o) => presignGet(o).split('X-Amz-Signature=')[1];
  assert.notEqual(sig(AWS), sig({ ...AWS, expires: 600 }));
  assert.notEqual(sig(AWS), sig({ ...AWS, path: '/test2.txt' }));
  assert.notEqual(sig(AWS), sig({ ...AWS, secretKey: AWS.secretKey + 'x' }));
});

test('adreste gizli anahtar geçmez', () => {
  assert.ok(!presignGet(AWS).includes(AWS.secretKey));
  assert.ok(!presignGet(AWS).includes(encodeURIComponent(AWS.secretKey)));
});
