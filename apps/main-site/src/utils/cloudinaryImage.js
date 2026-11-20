import { useState } from 'react';

// shortcut: optimize plain versioned upload URLs, use signed delivery URLs explicitly if required.
const publicUpload = /^(https:\/\/res\.cloudinary\.com\/[\w-]+\/image\/upload\/)(v\d+\/(?:[\w-]+\/)*[\w.-]+\.(?:jpe?g|png|webp))$/i;

export function cloudinaryImageUrl(source, size) {
  return typeof source === 'string'
    ? source.replace(publicUpload, `$1c_limit,f_auto,h_${size},q_auto,w_${size}/$2`)
    : source;
}

export function useCloudinaryImage(source, size, retryKey = source) {
  const [fallback, setFallback] = useState(null);
  const src = fallback && fallback.retryKey === retryKey ? fallback.src : cloudinaryImageUrl(source, size);
  return {
    src,
    onError: () => setFallback({ retryKey, src: src === source ? null : source }),
  };
}
