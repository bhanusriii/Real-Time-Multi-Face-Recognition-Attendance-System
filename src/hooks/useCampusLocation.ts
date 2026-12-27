import { useState, useEffect, useCallback } from 'react';
import { verifyLocation, LocationVerification } from '../services/api.ts';

export function useCampusLocation(enabled = true) {
  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [verification, setVerification] = useState<LocationVerification | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(enabled);
  const [gpsError, setGpsError] = useState<string | null>(null);

  const checkLocation = useCallback(
    async (lat?: number, lon?: number, acc?: number) => {
      if (!enabled) return;
      setIsLoading(true);
      try {
        const res = await verifyLocation({
          latitude: lat,
          longitude: lon,
          accuracy: acc,
        });
        setVerification(res);
      } catch (err: any) {
        setGpsError(err.message || 'Location verification error');
      } finally {
        setIsLoading(false);
      }
    },
    [enabled]
  );

  const requestGps = useCallback(() => {
    if (!enabled) return;

    if (!navigator.geolocation) {
      setGpsError('Geolocation is not supported by your browser.');
      setIsLoading(false);
      checkLocation(undefined, undefined, undefined);
      return;
    }

    setIsLoading(true);
    navigator.geolocation.getCurrentPosition(
      pos => {
        const { latitude, longitude, accuracy: acc } = pos.coords;
        setCoords({ latitude, longitude });
        setAccuracy(acc);
        setGpsError(null);
        checkLocation(latitude, longitude, acc);
      },
      err => {
        let msg = 'Failed to obtain GPS position.';
        if (err.code === err.PERMISSION_DENIED) {
          msg =
            'Geolocation access denied. Allow browser location permissions to record attendance.';
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          msg = 'GPS signal unavailable. Ensure device location services are enabled.';
        } else if (err.code === err.TIMEOUT) {
          msg = 'GPS request timed out.';
        }
        setGpsError(msg);
        checkLocation(coords?.latitude, coords?.longitude, accuracy || undefined);
      },
      {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 10000,
      }
    );
  }, [enabled, checkLocation, coords?.latitude, coords?.longitude, accuracy]);

  useEffect(() => {
    if (enabled) {
      requestGps();
    } else {
      setVerification(null);
      setIsLoading(false);
    }
  }, [enabled]);

  return {
    coords,
    accuracy,
    verification,
    isLoading,
    gpsError,
    refreshLocation: requestGps,
    reverifyWithCurrentCoords: () =>
      checkLocation(coords?.latitude, coords?.longitude, accuracy || undefined),
  };
}
