import {LocationManager} from "./LocationManager"
import {createClient} from "SupabaseClient.lspkg/supabase-snapcloud"

type CloudDrop = {
  drop_id: string
  user_id: string
  latitude: number
  longitude: number
  created_at: string
  reaction_counts: object
  photo_path?: string
}

@component
export class DropRepository extends BaseScriptComponent {
  @input
  supabaseProject: SupabaseProject

  @input
  @hint("Preview user ID (change this to simulate another user)")
  demoUserId: string = "preview-user-b"

  private locationManager: LocationManager
  private client: any
  private nearbyDrops: CloudDrop[] = []
  private reactionState: {[dropId: string]: any} = {}
  private displayedDropIds: {[dropId: string]: boolean} = {}
  // Prevent duplicate uploads when a confirmation event is delivered more
  // than once before the first Supabase request has completed.  This guard is
  // intentionally per-request and does not block creating another Drop after
  // the previous save has finished.
  private saveInFlight = false
  // A fast confirmation can arrive before OnStart has finished creating the
  // Supabase client. Keep that texture until initialization is complete
  // instead of silently dropping the user's Drop.
  private pendingSaveTextures: Texture[] = []
  // Snap Cloud applies RLS to Storage and database writes.  Keep the client
  // authenticated before a Drop save so a successful read cannot be mistaken
  // for a write-capable session.
  private authReady = false
  private authPromise: Promise<void> = Promise.resolve()
  // Remote Drops stay hidden until the current user has confirmed a photo.
  // Queries still run so the nearby count and unlock state remain current.
  private photoConfirmed = false

  onAwake(): void {
    // Install the callback before the asynchronous client/auth setup starts.
    // This makes a confirmation tap safe even during the first Preview frame.
    ;(globalThis as any).__saveDropCloud = (texture: Texture) => this.enqueueSave(texture)
    this.createEvent("OnStartEvent").bind(() => {
      console.log("[DropRepository] Starting Supabase query")
      this.initializeAndQuery()
    })
  }

  private async initializeAndQuery(): Promise<void> {
    if (!this.supabaseProject) {
      console.error("[DropRepository] SupabaseProject DropHere is not assigned")
      return
    }
    this.locationManager = this.sceneObject.getComponent(LocationManager.getTypeName()) as LocationManager
    if (!this.locationManager) {
      console.error("[DropRepository] LocationManager is missing")
      return
    }
    ;(globalThis as any).supabaseModule = require("LensStudio:SupabaseModule")
    const project = this.supabaseProject as any
    this.client = createClient(project.url, project.publicToken)
    console.log("[DropRepository] Supabase client created url=" + project.url)
    // Publish the callbacks as soon as the client exists.  Authentication can
    // take a moment in Preview; saveDrop waits on authPromise instead of
    // dropping a confirmation tap made during that window.
    ;(globalThis as any).__saveDropCloud = (texture: Texture) => this.saveDrop(texture)
    ;(globalThis as any).__revealNearbyDrops = () => this.revealNearbyDrops()
    ;(globalThis as any).__markPhotoConfirmed = () => { this.photoConfirmed = true; this.revealNearbyDrops() }
    ;(globalThis as any).__reactToDrop = (dropId: string, emoji: string) => this.reactToDrop(dropId, emoji)
    // The button explicitly requests the MY DROPS screen.  Other internal
    // refreshes (for example after saving a Drop) must only refresh data and
    // never open that screen over the nearby Drops view.
    ;(globalThis as any).__openMyDrops = () => this.queryMyDrops(true)
    // Reads must not be blocked by a slow device-auth handshake.  The old
    // working flow queried Drops immediately; keep that behavior while save
    // requests wait on authPromise inside saveDrop().
    this.authPromise = this.authenticate()
    this.authPromise.then(() => {
      console.log("[DropRepository] Supabase auth settled user=" + this.demoUserId + " authReady=" + this.authReady)
      this.flushPendingSaves()
    })
    console.log("[DropRepository] Current demo user: " + this.demoUserId + " authPending=true")
    await this.queryNearbyDrops()
    const refresh = this.createEvent("DelayedCallbackEvent")
      refresh.bind(async () => { await this.queryNearbyDrops(); if (this.photoConfirmed) this.revealNearbyDrops(); refresh.reset(30) })
    refresh.reset(30)
  }

  /**
   * Authenticate the Snap Cloud client before touching Storage/database.
   * Device auth is used on Spectacles; Preview falls back to anonymous auth.
   * Reads can still work without a session, but writes are expected to be
   * rejected by RLS, so the state is logged explicitly instead of silently
   * reporting a Drop as saved.
   */
  private async authenticate(): Promise<void> {
    const auth = this.client && this.client.auth
    if (!auth) {
      console.warn("[DropPersist] auth API unavailable; reads may work but writes can be rejected by RLS")
      return
    }
    try {
      if (typeof auth.getSession === "function") {
        const sessionResult = await auth.getSession()
        const existingSession = sessionResult && sessionResult.data && sessionResult.data.session
        if (existingSession) {
          this.authReady = true
          console.log("[DropPersist] existing Supabase session ready")
          return
        }
      }

      // This is the authentication sequence used by the installed
      // SnapCloudExamples package.  The Lens runtime supplies the Snapchat
      // identity when the token is an empty string; do not substitute the
      // preview-user id for the auth token.
      if (typeof auth.signInWithIdToken === "function") {
        const deviceResult = await auth.signInWithIdToken({provider: "snapchat", token: ""})
        if (deviceResult && !deviceResult.error) {
          this.authReady = true
          console.log("[DropPersist] Snapchat auth ready")
          return
        }
        if (deviceResult && deviceResult.error) {
          console.warn("[DropPersist] Snapchat auth unavailable in this runtime: " + (deviceResult.error.message || deviceResult.error.code || "unknown"))
        }
      }

      // Some SupabaseClient package revisions expose the convenience helper
      // instead of (or in addition to) the generic method.
      if (!this.authReady && typeof auth.signInWithSnapchat === "function") {
        const deviceResult = await auth.signInWithSnapchat()
        if (deviceResult && !deviceResult.error) {
          this.authReady = true
          console.log("[DropPersist] Snapchat auth ready (package helper)")
          return
        }
        if (deviceResult && deviceResult.error) {
          console.warn("[DropPersist] Snapchat helper unavailable in this runtime: " + (deviceResult.error.message || deviceResult.error.code || "unknown"))
        }
      }

      if (typeof auth.signInAnonymously === "function") {
        const previewResult = await auth.signInAnonymously()
        if (previewResult && !previewResult.error) {
          this.authReady = true
          console.log("[DropPersist] anonymous Supabase auth ready (Preview)")
          return
        }
        if (previewResult && previewResult.error) {
          console.warn("[DropPersist] anonymous auth failed: " + (previewResult.error.message || previewResult.error.code || "unknown"))
        }
      }
      console.warn("[DropPersist] no authenticated Supabase session; a Storage/insert RLS error will be reported with its operation")
    } catch (error) {
      this.logSupabaseError(error, "auth")
    }
  }

  private async queryMyDrops(openScreen: boolean = false): Promise<void> {
    if (!this.client) {
      console.warn("[MyDrops] Supabase client not ready")
      return
    }
    try {
      const result = await this.client.from("drops").select("*").eq("user_id", this.demoUserId).order("created_at", {ascending: false})
      if (result.error) { this.logSupabaseError(result.error, "my-drops-select"); return }
      const ownDrops = (result.data || []) as CloudDrop[]
      const reactions = ownDrops.reduce((sum, d) => {
        const c: any = this.normalizeReactionCounts((d as any).reaction_counts)
        return sum + Object.keys(c).reduce((n, k) => n + (Number(c[k]) || 0), 0)
      }, 0)
      const ids = ownDrops.map((d) => d.drop_id || "?").join(",")
      console.log("[MyDrops] loaded=" + ownDrops.length + " reactions=" + reactions + " ids=" + ids)
      if (openScreen) {
        const callback = (globalThis as any).__onMyDropsLoaded
        if (callback) callback(ownDrops, reactions)
      }
    } catch (error) {
      this.logSupabaseError(error, "my-drops-select")
    }
  }

  /** Queue a save made before Supabase initialization, or start it now. */
  private enqueueSave(texture: Texture): Promise<void> {
    if (!texture) {
      console.error("[DropPersist] save aborted: captured texture is missing")
      return Promise.resolve()
    }
    if (!this.client || !this.locationManager) {
      this.pendingSaveTextures.push(texture)
      console.log("[DropPersist] queued save until Supabase is ready pending=" + this.pendingSaveTextures.length)
      return Promise.resolve()
    }
    return this.saveDrop(texture)
  }

  private flushPendingSaves(): void {
    if (!this.pendingSaveTextures.length) return
    const pending = this.pendingSaveTextures.splice(0)
    console.log("[DropPersist] flushing queued saves count=" + pending.length)
    pending.forEach((texture) => this.saveDrop(texture))
  }

  private async saveDrop(texture: Texture): Promise<void> {
    if (!this.client || !this.locationManager) {
      // This branch is retained for callers that invoke saveDrop internally;
      // the public callback uses enqueueSave so no confirmation is lost.
      this.pendingSaveTextures.push(texture)
      console.log("[DropPersist] queued internal save until Supabase is ready pending=" + this.pendingSaveTextures.length)
      return
    }
    // Do not race the first Storage/DB request against the auth handshake.
    // This is especially important when the user reaches the camera quickly
    // after opening the Lens in Preview.
    if (!this.authReady && this.authPromise) {
      console.log("[DropPersist] waiting for Supabase auth before save")
      await this.authPromise
    }
    if (this.saveInFlight) {
      console.warn("[DropRepository] Drop save already in flight; duplicate request ignored")
      return
    }
    if (!texture) {
      console.error("[DropPersist] save aborted: captured texture is missing")
      return
    }
    // A nearby own Drop unlocks the zone, but it must not prevent the user
    // from saving another Drop.  The old early return here was the reason
    // confirmed photos appeared locally while no new row was written.
    if (this.nearbyDrops.some((drop) => drop.user_id === this.demoUserId)) {
      console.log("[DropRepository] Existing own Drop nearby; allowing new Drop save")
    }
    this.saveInFlight = true
    const uniqueDropId = this.demoUserId + "-" + Date.now().toString()
    const photoPath = "drops/" + uniqueDropId + ".jpg"
    const row: CloudDrop = {
      drop_id: uniqueDropId,
      user_id: this.demoUserId,
      latitude: this.locationManager.currentLatitude,
      longitude: this.locationManager.currentLongitude,
      created_at: new Date().toISOString(),
      reaction_counts: {love: 0, funny: 0, wow: 0}
    }
    try {
      console.log("[DropPersist] begin id=" + uniqueDropId + " user=" + row.user_id + " lat=" + row.latitude + " lon=" + row.longitude + " photo_path=" + photoPath)
      const jpegData = await this.textureToJPEG(texture)
      console.log("[DropPersist] upload start bucket=drop-photos path=" + photoPath + " bytes=" + jpegData.length)
      const uploadResult = await this.client.storage.from("drop-photos").upload(photoPath, jpegData, {contentType: "image/jpeg", upsert: false})
      if (uploadResult && uploadResult.error) {
        this.logSupabaseError(uploadResult.error, "photo-upload")
        throw uploadResult.error
      }
      console.log("[DropPersist] upload ok path=" + photoPath + " result=" + this.safeJson(uploadResult && (uploadResult.data || uploadResult)))

      // Request the inserted row back.  A bare insert can resolve without a
      // returned row, which made the previous log look successful even when a
      // policy silently discarded the write.
      const insertResult = await this.client.from("drops").insert({...row, photo_path: photoPath}).select("*")
      if (insertResult && insertResult.error) {
        this.logSupabaseError(insertResult.error, "drop-insert")
        throw insertResult.error
      }
      const insertedRows = (insertResult && insertResult.data) || []
      console.log("[DropPersist] insert ok id=" + row.drop_id + " returnedRows=" + (Array.isArray(insertedRows) ? insertedRows.length : 0))

      // Verify through a fresh SELECT, independently of the insert response.
      // This is the definitive check that the Drop is persisted and readable.
      const verifyResult = await this.client.from("drops").select("drop_id,user_id,photo_path,created_at,reaction_counts").eq("drop_id", uniqueDropId).limit(1)
      if (verifyResult && verifyResult.error) {
        this.logSupabaseError(verifyResult.error, "drop-verify")
        throw verifyResult.error
      }
      const verifiedRows = (verifyResult && verifyResult.data) || []
      if (!Array.isArray(verifiedRows) || verifiedRows.length === 0) {
        throw new Error("Drop insert returned no row during verification: " + uniqueDropId)
      }
      const verified = verifiedRows[0] as any
      console.log("[DropPersist] verify ok id=" + verified.drop_id + " user=" + verified.user_id + " photo_path=" + (verified.photo_path || "") + " reaction_counts=" + this.safeJson(verified.reaction_counts))
      console.log("[DropRepository] Insert success: " + row.drop_id)
      // Refresh the user's list for the MY DROPS button without opening that
      // screen.  Opening is reserved for an explicit button press.
      await this.queryMyDrops(false)
      await this.queryNearbyDrops()
      // Evaluate the refreshed 50 m set after insertion.  The newly created
      // own row is excluded, so the message is suppressed whenever another
      // user's Drop is present in the zone.
      const hasOtherNearbyDrop = this.nearbyDrops.some((drop) => drop.user_id !== this.demoUserId)
      if (!hasOtherNearbyDrop) {
        const showFirstDrop = (globalThis as any).__showFirstDropMessage
        if (showFirstDrop) showFirstDrop()
        console.log("[DropRepository] No other Drops nearby; first-drop message requested")
      }
      if (this.photoConfirmed) this.revealNearbyDrops()
      console.log("[DropPersist] save complete id=" + uniqueDropId)
    } catch (error) {
      this.logSupabaseError(error, "drop-save")
    } finally {
      this.saveInFlight = false
    }
  }

  /** Supabase JSON columns can arrive as an object or as a serialized string. */
  private normalizeReactionCounts(raw: any): {[key: string]: number} {
    let value = raw
    if (typeof value === "string") {
      try { value = JSON.parse(value) } catch (_) { value = {} }
    }
    const normalized: {[key: string]: number} = {}
    if (!value || typeof value !== "object" || Array.isArray(value)) return normalized
    Object.keys(value).forEach((key) => {
      const numberValue = Number(value[key])
      if (isFinite(numberValue) && numberValue >= 0) normalized[key] = Math.floor(numberValue)
    })
    return normalized
  }

  private async textureToJPEG(texture: Texture): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      Base64.encodeTextureAsync(texture, (encoded: string) => {
        const data = encoded.includes(",") ? encoded.split(",")[1] : encoded
        const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
        let binary = ""
        for (let i = 0; i < data.length; i += 4) {
          const a = chars.indexOf(data.charAt(i)), b = chars.indexOf(data.charAt(i + 1))
          const c = chars.indexOf(data.charAt(i + 2)), d = chars.indexOf(data.charAt(i + 3))
          const bits = (a << 18) | (b << 12) | ((c < 0 ? 0 : c) << 6) | (d < 0 ? 0 : d)
          binary += String.fromCharCode((bits >> 16) & 255)
          if (data.charAt(i + 2) !== "=") binary += String.fromCharCode((bits >> 8) & 255)
          if (data.charAt(i + 3) !== "=") binary += String.fromCharCode(bits & 255)
        }
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        resolve(bytes)
      }, () => reject(new Error("Base64 texture encoding failed")), CompressionQuality.HighQuality, EncodingType.Jpg)
    })
  }

  private async queryNearbyDrops(): Promise<void> {
    try {
      const queryResult = await this.client.from("drops").select("*")
      if (queryResult.error) throw queryResult.error
      const drops = queryResult.data as CloudDrop[]
      const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000
      const nearby = drops
        // Older rows may expose the stored image path under a legacy key.
        // Normalize it once so valid Drops are not discarded by reveal.
        .map((drop: any) => {
          if (!drop.photo_path) {
            drop.photo_path = drop.photo_url || drop.image_url || drop.photoPath || drop.imagePath || drop.storage_path || drop.path || drop.photo || ""
          }
          // Legacy preview rows were inserted with an empty photo_path even
          // though their images use the standard drops/<drop_id>.jpg key.
          if (!drop.photo_path && drop.drop_id) drop.photo_path = "drops/" + drop.drop_id + ".jpg"
          return drop as CloudDrop
        })
        .filter((drop) => new Date(drop.created_at).getTime() >= cutoff)
        .filter((drop) => this.locationManager.isNearby({latitude: drop.latitude, longitude: drop.longitude}))
        .sort((a, b) => this.locationManager.distanceTo(a) - this.locationManager.distanceTo(b))
        .slice(0, 10)
      this.nearbyDrops = nearby
      console.log("[DropRefresh] new=" + nearby.filter((d) => !this.displayedDropIds[d.drop_id]).length + " existing=" + nearby.filter((d) => !!this.displayedDropIds[d.drop_id]).length)
      console.log("[DropRepository] Supabase Drops selected: " + drops.length)
      console.log("[DropRepository] Nearby Supabase Drops (50m): " + nearby.length)
      nearby.forEach((drop: any) => console.log("[DropRepository] Nearby drop=" + drop.drop_id + " user=" + drop.user_id + " photo_path=" + (drop.photo_path || "") + " keys=" + Object.keys(drop).join(",")))
      const hasOwnDrop = nearby.some((drop) => drop.user_id === this.demoUserId)
      console.log("[DropRepository] Has active own Drop nearby: " + hasOwnDrop)
      const setCount = (globalThis as any).__setHiddenDropCount
      if (setCount) setCount(nearby.filter((drop) => drop.user_id !== this.demoUserId).length)
      // An active own Drop means this zone has already been unlocked. Reveal
      // remote photos immediately on load; otherwise users who return to an
      // unlocked zone can never see the existing Drops because creating a new
      // Drop is correctly blocked by the limit.
      if (hasOwnDrop) {
        console.log("[DropRepository] Existing own Drop unlocks nearby Drops")
        if (this.photoConfirmed) this.revealNearbyDrops()
        else console.log("[DropRepository] Drops remain hidden until photo confirmation")
      }
      return
    } catch (error) {
      this.logSupabaseError(error)
    }
  }

  private revealNearbyDrops(): void {
      const currentUser = this.demoUserId
      let displayed = 0
      const candidates = this.nearbyDrops
        .filter((drop) => drop.user_id !== currentUser && !!drop.photo_path)
        .slice(0, 10)
      const layoutTotal = candidates.length
      console.log("[DropRepository] Reveal candidates with photo: " + candidates.length)
      candidates.forEach((drop, candidateIndex) => {
        if (this.displayedDropIds[drop.drop_id]) return
        if (displayed >= 10) { console.log("[DropRepository] Drop " + drop.drop_id + " user=" + drop.user_id + " photo_path=" + (drop.photo_path || "") + " skipped: maximum 10 displayed"); return }
        if (!drop.photo_path) { console.log("[DropRepository] Drop " + drop.drop_id + " user=" + drop.user_id + " photo_path= skipped: missing photo_path"); return }
        // A few early preview rows were written with a path that differs from
        // the current `drops/<id>.jpg` convention. Try the stored key first,
        // then the legacy root key/extension before giving up. This preserves
        // the original remote-media loading path while recovering old Drops.
        const paths: string[] = [drop.photo_path || ""]
        if (drop.photo_path.indexOf("drops/") === 0) paths.push(drop.photo_path.substring(6))
        if (drop.photo_path.indexOf(".jpg") >= 0) {
          paths.push(drop.photo_path.replace(".jpg", ".jpeg"))
          paths.push(drop.photo_path.replace(".jpg", ".png"))
        }
        const remoteMedia = require("LensStudio:RemoteMediaModule") as RemoteMediaModule
        const internet = require("LensStudio:InternetModule") as InternetModule
        const tryPath = (pathIndex: number): void => {
          if (pathIndex >= paths.length) {
            console.warn("[DropRepository] Image load failed all paths: " + drop.drop_id)
            return
          }
          const path = paths[pathIndex]
          const publicResult = this.client.storage.from("drop-photos").getPublicUrl(path)
          const url = publicResult && (publicResult.publicUrl || (publicResult.data && publicResult.data.publicUrl))
          if (!url) { tryPath(pathIndex + 1); return }
          console.log("[DropRepository] Loading photo: " + path + " URL: " + url)
          const resource = (internet as any).makeResourceFromUrl(url)
          remoteMedia.loadResourceAsImageTexture(resource, (texture: Texture) => {
            displayed++
            console.log("[DropRepository] Image load success: " + path)
            const spawn = (globalThis as any).__spawnNearbyDrop
            console.log("[REMOTE TRACE] calling remote Polaroid creator: __spawnNearbyDrop")
            if (spawn) spawn(texture, candidateIndex, drop.drop_id, this.normalizeReactionCounts((drop as any).reaction_counts), layoutTotal, this.locationManager.distanceTo(drop), drop.created_at)
            this.displayedDropIds[drop.drop_id] = true
            console.log("[DropRepository] Nearby Polaroids displayed: " + displayed)
          }, (_error: string) => {
            console.warn("[DropRepository] Image load failed: " + path + " " + _error)
            tryPath(pathIndex + 1)
          })
        }
        tryPath(0)
      })
      console.log("[DropRepository] Remote Drops revealed: " + displayed)
  }

  private async reactToDrop(dropId: string, emoji: string): Promise<void> {
    try {
      if (!this.client) { console.warn("[Reaction] Supabase client not ready"); return }
      const reactionKey = emoji === "❤️" ? "love" : emoji === "😂" ? "funny" : emoji === "😮" ? "wow" : emoji
      const knownDrop = this.nearbyDrops.find((drop) => drop.drop_id === dropId)
      if (knownDrop && knownDrop.user_id === this.demoUserId) return
      const result = await this.client.from("drops").select("reaction_counts").eq("drop_id", dropId)
      if (result.error) { this.logSupabaseError(result.error, "reaction-select"); throw result.error }
      const counts = this.normalizeReactionCounts(result.data && result.data[0] && result.data[0].reaction_counts)
      const oldCount = Number(counts[reactionKey]) || 0
      counts[reactionKey] = oldCount + 1
      this.reactionState[dropId] = counts
      console.log("[Reaction] DOWN " + reactionKey + " drop=" + dropId)
      console.log("[Reaction] UP " + reactionKey + " drop=" + dropId)
      console.log("[Reaction] drop=" + dropId + " emoji=" + reactionKey + " old=" + oldCount + " new=" + counts[reactionKey])
      const update = await this.client.from("drops").update({reaction_counts: counts}).eq("drop_id", dropId).select("drop_id,reaction_counts")
      if (update.error) { this.logSupabaseError(update.error, "reaction-update"); throw update.error }
      console.log("[Reaction] Supabase update success")
      console.log("[Reaction] saved " + reactionKey + "=" + counts[reactionKey] + " drop=" + dropId)
      await this.queryNearbyDrops()
    } catch (error) { this.logSupabaseError(error, "reaction-save") }
  }

  private safeJson(value: any): string {
    try { return JSON.stringify(value) } catch (_) { return "[unserializable]" }
  }

  private logSupabaseError(error: any, operation: string = "request"): void {
    const supabaseError = error as any
    console.warn("[DropRepository] Supabase request failed operation=" + operation + " code=" + (supabaseError?.code || "") + " message=" + (supabaseError?.message || "") + " details=" + (supabaseError?.details || "") + " hint=" + (supabaseError?.hint || ""))
    console.warn("[DropPersist] " + operation + " error=" + this.safeJson(supabaseError))
  }

}
