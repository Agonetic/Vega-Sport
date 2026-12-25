import { useEffect, useState } from 'react';

export function useResource(path) {
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    let live = true;
    fetch(path).then(async (r) => live && setState({ status: r.status, data: r.ok ? await r.json() : null }), () => live && setState({ status: 0 }));
    return () => { live = false; };
  }, [path]);
  return state;
}
