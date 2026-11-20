export function cloudinaryUploadOptions(purpose, dataUri = '') {
 const contentImage=purpose==='club_page'||purpose.endsWith('_event');
 // Legacy uploads can label bare base64 as JPEG regardless of its actual format.
 const isJpeg = dataUri.startsWith('/9j/', dataUri.indexOf(',') + 1);
 return {
  folder:purpose==='club_page'?'club-pages':purpose.endsWith('_event')?'events':'execom',
  ...(isJpeg ? { format: 'webp' } : {}),
  transformation:[
   contentImage?{width:2000,height:2000,crop:'limit'}:{width:800,height:800,crop:'fill',gravity:'face'},
   {quality:'auto'},
  ],
 };
}
