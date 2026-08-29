type DropCoordinate = { latitude: number; longitude: number }

@component
export class LocationManager extends BaseScriptComponent {
  @input
  @hint("Preview latitude used instead of device GPS")
  demoLatitude: number = 40.4168

  @input
  @hint("Preview longitude used instead of device GPS")
  demoLongitude: number = -3.7038

  public static readonly NEARBY_RADIUS = 50
  public currentLatitude = 0
  public currentLongitude = 0

  private readonly demoDrops: DropCoordinate[] = [
    {latitude: 40.4168, longitude: -3.7038},
    {latitude: 40.4169, longitude: -3.7038},
    {latitude: 40.4174, longitude: -3.7038}
  ]

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.updateLocation())
  }

  public isNearby(drop: DropCoordinate): boolean {
    return this.distanceMeters(this.currentLatitude, this.currentLongitude, drop.latitude, drop.longitude) <= LocationManager.NEARBY_RADIUS
  }

  public distanceTo(drop: DropCoordinate): number {
    return this.distanceMeters(this.currentLatitude, this.currentLongitude, drop.latitude, drop.longitude)
  }

  public countNearbyDrops(drops: DropCoordinate[] = this.demoDrops): number {
    return drops.filter((drop) => this.isNearby(drop)).length
  }

  private updateLocation(): void {
    if (global.deviceInfoSystem.isEditor()) {
      this.currentLatitude = this.demoLatitude
      this.currentLongitude = this.demoLongitude
      this.reportNearby()
      return
    }
    const service = GeoLocation.createLocationService()
    service.getCurrentPosition((position: GeoPosition) => {
      this.currentLatitude = position.latitude
      this.currentLongitude = position.longitude
      this.reportNearby()
    }, (error: string) => console.warn("[LocationManager] Location unavailable: " + error))
  }

  private reportNearby(): void {
    console.log("[LocationManager] Nearby Drops (" + LocationManager.NEARBY_RADIUS + "m): " + this.countNearbyDrops())
  }

  private distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const radians = Math.PI / 180
    const dLat = (lat2 - lat1) * radians
    const dLon = (lon2 - lon1) * radians
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * radians) * Math.cos(lat2 * radians) * Math.sin(dLon / 2) * Math.sin(dLon / 2)
    return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  }
}
