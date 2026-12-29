interface PhotonFeature {
  properties: {
    name?: string;
    street?: string;
    housenumber?: string;
    city?: string;
    town?: string;
    village?: string;
    county?: string;
    state?: string;
    country?: string;
  };
}

export async function reverseGeocode(
  lng: number,
  lat: number
): Promise<{ name: string; subtitle: string }> {
  const fallbackName = `${lat.toFixed(4)}°N, ${lng.toFixed(4)}°E`;

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { name: fallbackName, subtitle: 'Brak sieci' };
  }

  try {
    const url = `https://photon.komoot.io/reverse?lon=${lng.toFixed(6)}&lat=${lat.toFixed(6)}&limit=1`;
    const res = await fetch(url);
    if (!res.ok) return { name: fallbackName, subtitle: 'Punkt na mapie' };

    const data = (await res.json()) as { features?: PhotonFeature[] };
    const props = data.features?.[0]?.properties;
    if (!props) return { name: fallbackName, subtitle: 'Punkt na mapie' };

    const primary =
      props.name ||
      (props.street ? `${props.street}${props.housenumber ? ` ${props.housenumber}` : ''}` : '') ||
      props.village ||
      props.town ||
      props.city ||
      fallbackName;

    const placeParts = [
      props.city || props.town || props.village,
      props.county || props.state,
      props.country,
    ].filter((part): part is string => Boolean(part) && part !== primary);

    const uniqueParts = Array.from(new Set(placeParts));
    const subtitle =
      uniqueParts.length > 0
        ? uniqueParts.slice(0, 2).join(', ')
        : `${lat.toFixed(4)}°N, ${lng.toFixed(4)}°E`;

    return { name: primary, subtitle };
  } catch {
    return { name: fallbackName, subtitle: 'Punkt na mapie' };
  }
}
