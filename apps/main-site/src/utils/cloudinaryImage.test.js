import assert from 'node:assert/strict';
import test from 'node:test';
import { cloudinaryImageUrl } from './cloudinaryImage.js';

const upload = 'https://res.cloudinary.com/example/image/upload/';

test('public photos use a fixed Cloudinary limit without rewriting version, folders, or extension', () => {
  assert.equal(
    cloudinaryImageUrl(upload + 'v18200/events/launch.jpg', 640),
    upload + 'c_limit,f_auto,h_640,q_auto,w_640/v18200/events/launch.jpg',
  );
  assert.equal(
    cloudinaryImageUrl(upload + 'v18201/execom/portrait.webp', 192),
    upload + 'c_limit,f_auto,h_192,q_auto,w_192/v18201/execom/portrait.webp',
  );
  assert.equal(
    cloudinaryImageUrl(upload + 'v18202/photos/poster.png', 1280),
    upload + 'c_limit,f_auto,h_1280,q_auto,w_1280/v18202/photos/poster.png',
  );
});

test('Cloudinary delivery leaves other hosts, signed URLs, transformed URLs, and unsupported paths alone', () => {
  for (const source of [
    null,
    '/img/portrait.jpg',
    'https://other.example/v18200/events/launch.jpg',
    'https://res.cloudinary.com.other.example/example/image/upload/v18200/events/launch.jpg',
    upload + 's--token--/v18200/events/launch.jpg',
    upload + 'w_300/v18200/events/launch.jpg',
    upload + 'v18200/events/launch.jpg?__cld_token__=token',
    upload + 'events/launch.jpg',
    upload + 'v18200/events/../launch.jpg',
    upload + 'v18200/events/movie.gif',
    upload + 'v18200/events/logo.svg',
  ]) {
    assert.equal(cloudinaryImageUrl(source, 640), source);
  }
});
