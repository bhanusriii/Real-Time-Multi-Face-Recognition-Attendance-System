import type { CampusSettings } from './database.ts';

/**
 * Calculates great-circle distance between two points on a sphere
 * using the Haversine Formula.
 * Returns distance in meters.
 */
export function calculateHaversineDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000; // Earth's mean radius in meters
  const toRad = (deg: number) => (deg * Math.PI) / 180.0;

  const φ1 = toRad(lat1);
  const φ2 = toRad(lat2);
  const Δφ = toRad(lat2 - lat1);
  const Δλ = toRad(lon2 - lon1);

  const a =
    Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
    Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c;
}

export interface LocationVerificationResult {
  isVerified: boolean;
  coordinatesConfirmed: boolean;
  distanceMeters: number;
  allowedRadiusMeters: number;
  accuracyMeters?: number;
  minimumAccuracyMeters: number;
  reason: string;
  campusName: string;
  clientCoordinates: { latitude: number | null; longitude: number | null };
  campusCoordinates: { latitude: number | null; longitude: number | null };
}

/**
 * Validates GPS location against campus settings on the server side.
 * Never invents campus coordinates: requires an administrator to enter and explicitly confirm
 * verified latitude and longitude values for LBRCE, Mylavaram, Andhra Pradesh before attendance
 * can be recorded. Default permitted campus radius is 100 metres.
 */
export function verifyCampusLocation(
  clientLat?: number,
  clientLon?: number,
  accuracy?: number,
  settings?: CampusSettings
): LocationVerificationResult {
  const defaultCampus: CampusSettings = {
    campus_name: 'Lakireddy Bali Reddy College of Engineering (LBRCE), Mylavaram, Andhra Pradesh, India',
    campus_latitude: null,
    campus_longitude: null,
    coordinates_confirmed: false,
    allowed_radius: 100,
    minimum_location_accuracy: 60,
    location_restriction_enabled: true,
    recognition_threshold: 0.96,
  };

  const campus = settings || defaultCampus;

  // If location restriction is explicitly disabled by administrator in system settings
  if (!campus.location_restriction_enabled) {
    return {
      isVerified: true,
      coordinatesConfirmed: campus.coordinates_confirmed,
      distanceMeters: 0,
      allowedRadiusMeters: campus.allowed_radius,
      accuracyMeters: accuracy,
      minimumAccuracyMeters: campus.minimum_location_accuracy,
      reason: 'Location restriction is disabled by administrator in system settings.',
      campusName: campus.campus_name,
      clientCoordinates: {
        latitude: clientLat !== undefined && !isNaN(clientLat) ? clientLat : null,
        longitude: clientLon !== undefined && !isNaN(clientLon) ? clientLon : null,
      },
      campusCoordinates: {
        latitude: campus.campus_latitude,
        longitude: campus.campus_longitude,
      },
    };
  }

  // Block attendance if verified LBRCE coordinates have not been entered and confirmed by administrator
  if (
    !campus.coordinates_confirmed ||
    campus.campus_latitude === null ||
    campus.campus_longitude === null ||
    isNaN(campus.campus_latitude) ||
    isNaN(campus.campus_longitude)
  ) {
    return {
      isVerified: false,
      coordinatesConfirmed: false,
      distanceMeters: -1,
      allowedRadiusMeters: campus.allowed_radius,
      accuracyMeters: accuracy,
      minimumAccuracyMeters: campus.minimum_location_accuracy,
      reason:
        'Verified campus coordinates for LBRCE, Mylavaram have not yet been entered and confirmed by an administrator in Location Settings.',
      campusName: campus.campus_name,
      clientCoordinates: {
        latitude: clientLat !== undefined && !isNaN(clientLat) ? clientLat : null,
        longitude: clientLon !== undefined && !isNaN(clientLon) ? clientLon : null,
      },
      campusCoordinates: {
        latitude: campus.campus_latitude,
        longitude: campus.campus_longitude,
      },
    };
  }

  // Check missing GPS from client device
  if (clientLat === undefined || clientLon === undefined || isNaN(clientLat) || isNaN(clientLon)) {
    return {
      isVerified: false,
      coordinatesConfirmed: true,
      distanceMeters: -1,
      allowedRadiusMeters: campus.allowed_radius,
      minimumAccuracyMeters: campus.minimum_location_accuracy,
      reason: 'Missing or invalid GPS coordinates from client device.',
      campusName: campus.campus_name,
      clientCoordinates: { latitude: null, longitude: null },
      campusCoordinates: { latitude: campus.campus_latitude, longitude: campus.campus_longitude },
    };
  }

  // Check GPS accuracy
  if (accuracy !== undefined && !isNaN(accuracy) && accuracy > campus.minimum_location_accuracy) {
    return {
      isVerified: false,
      coordinatesConfirmed: true,
      distanceMeters: -1,
      accuracyMeters: accuracy,
      allowedRadiusMeters: campus.allowed_radius,
      minimumAccuracyMeters: campus.minimum_location_accuracy,
      reason: `GPS accuracy is too low (±${Math.round(accuracy)}m). Minimum required is ±${campus.minimum_location_accuracy}m.`,
      campusName: campus.campus_name,
      clientCoordinates: { latitude: clientLat, longitude: clientLon },
      campusCoordinates: { latitude: campus.campus_latitude, longitude: campus.campus_longitude },
    };
  }

  const distance = calculateHaversineDistance(
    clientLat,
    clientLon,
    campus.campus_latitude,
    campus.campus_longitude
  );

  const roundedDistance = Math.round(distance * 10) / 10;
  const isInside = roundedDistance <= campus.allowed_radius;

  return {
    isVerified: isInside,
    coordinatesConfirmed: true,
    distanceMeters: roundedDistance,
    allowedRadiusMeters: campus.allowed_radius,
    accuracyMeters: accuracy,
    minimumAccuracyMeters: campus.minimum_location_accuracy,
    reason: isInside
      ? `Verified inside ${campus.campus_name} boundary (${roundedDistance}m from confirmed center, radius ${campus.allowed_radius}m).`
      : `Outside authorized campus area. Device is ${roundedDistance}m away (maximum permitted radius is ${campus.allowed_radius}m).`,
    campusName: campus.campus_name,
    clientCoordinates: { latitude: clientLat, longitude: clientLon },
    campusCoordinates: { latitude: campus.campus_latitude, longitude: campus.campus_longitude },
  };
}
