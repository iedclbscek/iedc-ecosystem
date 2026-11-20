import test from 'node:test';
import assert from 'node:assert/strict';
import {cloudinaryUploadOptions} from './mediaUpload.js';
test('event posters and club-page images retain their selected aspect ratio',()=>{
 for(const purpose of ['iedc_event','club_event','club_page']){
  const options=cloudinaryUploadOptions(purpose);
  assert.equal(options.transformation[0].crop,'limit');
  assert.equal(options.folder,purpose==='club_page'?'club-pages':'events');
 }
});
test('profile uploads keep the existing square face crop',()=>{
 assert.deepEqual(cloudinaryUploadOptions('profile').transformation[0],{width:800,height:800,crop:'fill',gravity:'face'});
});

test('JPEG uploads store WebP with automatic quality',()=>{
 for (const purpose of ['profile', 'iedc_event', 'club_event', 'club_page']) {
  const options = cloudinaryUploadOptions(purpose, 'data:image/jpeg;base64,/9j/4AAQ');
  assert.equal(options.format, 'webp');
  assert.deepEqual(options.transformation[1], { quality: 'auto' });
 }
});

test('other formats keep their type, even when a legacy upload labels them JPEG',()=>{
 for (const dataUri of [
  'data:image/png;base64,iVBORw0KGgo=',
  'data:image/webp;base64,UklGRiIAAABXRUJQ',
  'data:image/gif;base64,R0lGODlh',
  'data:image/svg+xml;base64,PHN2Zz4=',
  'data:image/jpeg;base64,iVBORw0KGgo=',
 ]) {
  const options = cloudinaryUploadOptions('club_page', dataUri);
  assert.equal(options.format, undefined);
  assert.deepEqual(options.transformation[1], { quality: 'auto' });
 }
});
