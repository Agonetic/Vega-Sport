const ORIGIN = 'https://img.example.invalid/crests';

export function crestUrl(id) {
  return id ? `${ORIGIN}/${id}.png` : '/crest-placeholder.svg';
}
