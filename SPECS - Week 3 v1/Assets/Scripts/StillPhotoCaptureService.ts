@component
export class StillPhotoCaptureService extends BaseScriptComponent {
  @input
  @hint("Center-cropped live camera texture used by the viewfinder and Preview capture")
  liveCropTexture: Texture

  @input
  @hint("Dedicated crop texture used for the high-resolution still on physical Specs")
  stillCropTexture: Texture

  private readonly cameraModule: CameraModule = require("LensStudio:CameraModule")
  private readonly isEditor = global.deviceInfoSystem.isEditor()
  private capturedFrame: ImageFrame | null = null
  private capturedTexture: Texture | null = null
  private previewCameraTexture: Texture | null = null
  private previewCameraProvider: CameraTextureProvider | null = null
  private frameRegistration: EventRegistration | null = null
  private previewFrameReady = false
  private frozenPreviewTexture: Texture | null = null
  private cropAmount = 0.2
  private captureInProgress = false
  private captureListeners: ((texture: Texture) => void)[] = []

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.startPreviewCamera())
    this.createEvent("OnDestroyEvent").bind(() => this.cleanup())
  }

  public get imageFrame(): ImageFrame | null {
    return this.capturedFrame
  }

  public get texture(): Texture | null {
    return this.capturedTexture
  }

  public get livePreviewTexture(): Texture | null {
    return this.liveCropTexture || this.previewCameraTexture
  }

  public setCropAmount(amount: number): void {
    this.cropAmount = Math.max(0, Math.min(0.8, amount))
    this.applyCrop(this.liveCropTexture, this.previewCameraTexture)
    this.applyCrop(this.stillCropTexture, this.previewCameraTexture)
  }

  public addCaptureListener(listener: (texture: Texture) => void): void {
    this.captureListeners.push(listener)
  }

  public removeCaptureListener(listener: (texture: Texture) => void): void {
    const index = this.captureListeners.indexOf(listener)
    if (index >= 0) {
      this.captureListeners.splice(index, 1)
    }
  }

  public async capture(): Promise<Texture> {
    if (this.captureInProgress) {
      throw new Error("A still-photo capture is already in progress")
    }

    this.captureInProgress = true
    try {
      if (this.isEditor) {
        return this.capturePreviewFrame()
      }

      const request = CameraModule.createImageRequest()
      const frame = await this.cameraModule.requestImage(request)
      if (!frame || !frame.texture) {
        throw new Error("CameraModule returned no image texture")
      }

      this.capturedFrame = frame
      if (!this.stillCropTexture) {
        return this.commitCapturedTexture(frame.texture)
      }

      const stillCropProvider = this.stillCropTexture.control as RectCropTextureProvider
      stillCropProvider.inputTexture = frame.texture
      this.applyCrop(this.stillCropTexture, frame.texture)
      await this.waitForTextureUpdate()
      const croppedStill = ProceduralTextureProvider.createFromTexture(this.stillCropTexture)
      return this.commitCapturedTexture(croppedStill)
    } finally {
      this.captureInProgress = false
    }
  }

  private commitCapturedTexture(texture: Texture): Texture {
    this.capturedTexture = texture
    this.captureListeners.forEach((listener) => listener(texture))
    return texture
  }

  private startPreviewCamera(): void {
    const request = CameraModule.createCameraRequest()
    request.cameraId = CameraModule.CameraId.Default_Color
    request.imageSmallerDimension = this.isEditor ? 352 : 756

    this.previewCameraTexture = this.cameraModule.requestCamera(request)
    this.previewCameraProvider = this.previewCameraTexture.control as CameraTextureProvider
    if (this.liveCropTexture) {
      const liveCropProvider = this.liveCropTexture.control as RectCropTextureProvider
      liveCropProvider.inputTexture = this.previewCameraTexture
      this.applyCrop(this.liveCropTexture, this.previewCameraTexture)
    }

    this.frameRegistration = this.previewCameraProvider.onNewFrame.add(() => {
      if (!this.previewFrameReady) {
        console.log("[StillPhotoCaptureService] Preview camera frame ready")
      }
      this.previewFrameReady = true
    })
  }

  private capturePreviewFrame(): Texture {
    if (!this.previewCameraTexture || !this.previewCameraProvider || !this.previewFrameReady) {
      throw new Error("Preview camera has not produced a frame yet")
    }

    const source = this.liveCropTexture || this.previewCameraTexture
    this.frozenPreviewTexture = ProceduralTextureProvider.createFromTexture(source)
    if (!this.frozenPreviewTexture) {
      throw new Error("Preview frame could not be frozen")
    }
    return this.commitCapturedTexture(this.frozenPreviewTexture)
  }

  private applyCrop(texture: Texture, source: Texture | null): void {
    if (!texture) {
      return
    }

    const provider = texture.control as RectCropTextureProvider
    const sourceAspect = source && source.getHeight() > 0
      ? source.getWidth() / source.getHeight()
      : 4 / 3
    const halfHeight = 1 - this.cropAmount
    const halfWidth = halfHeight / sourceAspect
    provider.cropRect.left = -halfWidth
    provider.cropRect.right = halfWidth
    provider.cropRect.bottom = -halfHeight
    provider.cropRect.top = halfHeight
  }

  private waitForTextureUpdate(): Promise<void> {
    return new Promise((resolve) => {
      const event = this.createEvent("DelayedCallbackEvent")
      event.bind(() => resolve())
      event.reset(0)
    })
  }

  private cleanup(): void {
    if (this.previewCameraProvider && this.frameRegistration) {
      this.previewCameraProvider.onNewFrame.remove(this.frameRegistration)
      this.frameRegistration = null
    }
  }
}
