import { useLocation } from 'react-router';

/** The router's path and query, for tests to read (`data-testid="location"`). */
export default function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}
