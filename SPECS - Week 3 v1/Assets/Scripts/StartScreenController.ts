import {Interactable} from "SpectaclesInteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import {RoundedRectangle} from "SpectaclesUIKit.lspkg/Scripts/Visuals/RoundedRectangle/RoundedRectangle"

@component
export class StartScreenController extends BaseScriptComponent {
  @allowUndefined @input iconCamera: Texture
  @allowUndefined @input iconGallery: Texture
  @allowUndefined @input iconLocation: Texture
  /** Inspector-only preview data. It never writes to Supabase. */
  @input simulateMyDropReactions: boolean = false
  @input simulatedLove: number = 2
  @input simulatedFunny: number = 1
  @input simulatedWow: number = 1
  private panel: SceneObject
  private startButton: SceneObject
  /** The MY DROPS control lives on the start card and must survive a screen round-trip. */
  private myDropsButton: SceneObject
  private myDropsButtonLabel: SceneObject
  private cameraObject: SceneObject
  private started = false
  private hiddenDropsText: Text
  private myDropsPanel: SceneObject
  private myDropsBackButton: SceneObject
  private myDropsBackground: SceneObject
  private myDropsBackVisualCreated = false
  private transitioning = false

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => {
      this.cameraObject = this.getSceneObject()
      this.createStartScreen()
    })
  }

  private createStartScreen(): void {
    if (!this.cameraObject) return
    this.setCameraUi(false)
    const legacyPrompt = this.findChild("Daily Prompt")
    if (legacyPrompt) legacyPrompt.enabled = false
    // Reuse this single head-following container as the complete start-card root.
    // All visual/text/button children are parented here; no extra background is created.
    this.panel = global.scene.createSceneObject("StartCardRoot")
    this.panel.setParent(this.cameraObject)
    this.panel.getTransform().setLocalPosition(new vec3(0, 5, -55))
    this.panel.getTransform().setLocalScale(new vec3(1, 1, 1))
    const startPlane = this.cameraObject.copySceneObject(this.findChild("Photo Shutter Button"))
    startPlane.name = "DROP HERE Start Background Plane"
    startPlane.setParent(this.panel)
    startPlane.enabled = true
    // The shutter source is cloned for the card; never carry its red visual
    // into the intro screen.
    for (let i = 0; i < startPlane.getChildrenCount(); i++) {
      const child = startPlane.getChild(i)
      if (child.name === "Camera Shutter Visual") child.enabled = false
    }
    startPlane.getTransform().setLocalPosition(new vec3(0, 0, 0))
    startPlane.getTransform().setLocalScale(new vec3(13.5, 12.5, 0.06))
    const planeVisual = startPlane.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
    if (planeVisual) {
      const m = planeVisual.getMaterial(0).clone()
      m.mainPass.baseColor = new vec4(0.96, 0.94, 0.88, 1)
      m.mainPass.blendMode = BlendMode.Disabled
      planeVisual.clearMaterials(); planeVisual.addMaterial(m)
      planeVisual.renderOrder = 1; (planeVisual as any).depthTest = false
      planeVisual.enabled = false
    }
    const roundedCard = global.scene.createSceneObject("Rounded Start Card Background")
    roundedCard.setParent(this.panel)
    roundedCard.getTransform().setLocalPosition(new vec3(0, -0.8, 0))
    roundedCard.getTransform().setLocalScale(new vec3(1, 1, 1))
    const rounded = roundedCard.createComponent(RoundedRectangle.getTypeName()) as any
    rounded.size = new vec2(13.5, 14.1)
    rounded.cornerRadius = 0.9
    rounded.backgroundColor = new vec4(0.96, 0.94, 0.88, 1)
    rounded.initialize()
    console.log("[StartCardDebug] rounded background created size=13.5x12.5 radius=1.5 enabled=" + roundedCard.enabled)
    console.log("[StartCardDebug] object=" + startPlane.name + " parent=" + (startPlane.getParent() ? startPlane.getParent().name : "null") + " component=" + (planeVisual ? "RenderMeshVisual" : "none") + " localScale=" + startPlane.getTransform().getLocalScale().toString() + " worldScale=" + startPlane.getTransform().getWorldScale().toString())
    const card = this.cameraObject.copySceneObject(this.findChild("Photo Shutter Button"))
    card.name = "DROP HERE Start Card"
    card.setParent(this.panel)
    // The rounded PNG background is the sole card backing; disable the legacy square clone.
    card.enabled = false
    card.getTransform().setLocalPosition(new vec3(0, 0, -1))
    card.getTransform().setLocalScale(new vec3(3.2, 1.8, 0.08))
    card.getComponents("Component.ScriptComponent").forEach((s: ScriptComponent) => s.enabled = false)
    const cardVisual = card.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
    if (cardVisual) { const m = cardVisual.getMaterial(0).clone(); m.mainPass.baseColor = new vec4(0.96, 0.93, 0.86, 0.96); m.mainPass.blendMode = BlendMode.Disabled; cardVisual.clearMaterials(); cardVisual.addMaterial(m); cardVisual.renderOrder = 1; (cardVisual as any).depthTest = false }
    this.addText("DROP HERE", 0, 4.2, 50, "Start Title", 1)
    this.hiddenDropsText = this.addText("0 hidden drops nearby", 0, -1.2, 30, "NearbyCount", 1)
    this.addIcon(this.iconLocation, -3.75, -1.2, "Nearby Location Icon")
    ;(globalThis as any).__setHiddenDropCount = (count: number) => {
      if (this.hiddenDropsText) this.hiddenDropsText.text = count + " hidden drops nearby"
    }
    const countPill = this.cameraObject.copySceneObject(this.findChild("Photo Shutter Button"))
    countPill.name = "Hidden Drops Count Pill"
    countPill.setParent(this.panel)
    countPill.getTransform().setLocalPosition(new vec3(0, -1.2, 0.7))
    countPill.getTransform().setLocalScale(new vec3(1.45, 0.22, 0.04))
    countPill.getComponents("Component.ScriptComponent").forEach((s: ScriptComponent) => s.enabled = false)
    const pillVisual = countPill.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
    if (pillVisual) { const m = pillVisual.getMaterial(0).clone(); m.mainPass.baseColor = new vec4(0.9, 0.95, 1, 0.96); m.mainPass.blendMode = BlendMode.Disabled; pillVisual.clearMaterials(); pillVisual.addMaterial(m); pillVisual.renderOrder = 2; (pillVisual as any).depthTest = false }
    this.addText("Leave yours to reveal them", 0, 1.9, 32, "Start Subtitle", 1)
    this.createStartButton()
    this.createMyDropsButton()
    ;(globalThis as any).__onMyDropsLoaded = (drops: any[], reactions: number) => this.showMyDrops(drops, reactions)
    this.bringStartContentTowardCamera(startPlane)
    const hideCameraUi = this.createEvent("DelayedCallbackEvent")
    hideCameraUi.bind(() => this.setCameraUi(false))
    hideCameraUi.reset(0.25)
  }

  private createMyDropsButton(): void {
    const source = this.findChild("Photo Shutter Button")
    if (!source) return
    const button = this.cameraObject.copySceneObject(source)
    button.name = "MY DROPS Button"
    this.myDropsButton = button
    button.setParent(this.panel)
    button.enabled = true
    button.getTransform().setLocalPosition(new vec3(0, -5.8, 1))
    button.getTransform().setLocalScale(new vec3(3.7, 1.35, 0.6))
    button.getComponents("Component.ScriptComponent").forEach((s: ScriptComponent) => s.enabled = false)
    const visual = button.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
    if (visual) {
      // The copied shutter is only an interaction source.  Give its disabled
      // mesh a neutral material as well, so the MY DROPS root is never treated
      // as the camera's red shutter when the other screen is opened.
      const material = visual.getMaterial(0).clone()
      material.mainPass.baseColor = new vec4(0.953, 0.647, 0.357, 1)
      material.mainPass.blendMode = BlendMode.Disabled
      visual.clearMaterials(); visual.addMaterial(material)
      visual.enabled = false
    }
    // Keep the interaction root's transform/collider untouched, but render
    // the capsule from a child whose inverse scale cancels the non-uniform
    // button scale. This keeps the corner radius circular instead of making
    // the ends look stretched.
    const roundedMyDrops = button.createComponent(RoundedRectangle.getTypeName()) as any
    roundedMyDrops.enabled = false
    const visualRoot = global.scene.createSceneObject("MY DROPS Rounded Visual")
    visualRoot.setParent(button)
    visualRoot.getTransform().setLocalPosition(new vec3(0, 0, 0.08))
    visualRoot.getTransform().setLocalScale(new vec3(1 / 3.7, 1 / 1.35, 1))
    const roundedVisual = visualRoot.createComponent(RoundedRectangle.getTypeName()) as any
    // Give MY DROPS a little more breathing room while preserving a true
    // capsule silhouette (the inverse parent scale keeps the radius round).
    roundedVisual.size = new vec2(4.44, 1.62)
    roundedVisual.cornerRadius = 0.81
    roundedVisual.backgroundColor = new vec4(0.953, 0.647, 0.357, 1)
    roundedVisual.renderOrder = 3
    roundedVisual.initialize()
    const labelObj = global.scene.createSceneObject("MY DROPS Label"); this.myDropsButtonLabel = labelObj; labelObj.setParent(this.panel); labelObj.getTransform().setLocalPosition(new vec3(0.45, -5.8, 1.2)); const label = labelObj.createComponent("Component.Text") as Text; label.text = "MY DROPS"; label.size = 20; label.textFill.color = new vec4(1,1,1,1); label.renderOrder = 50; this.addIcon(this.iconGallery, -1.35, -5.8, "MY DROPS Gallery Icon")
    const interactable = button.getComponent(Interactable.getTypeName()) as Interactable
    if (interactable) { interactable.enabled = true; interactable.onTriggerStart.add(() => { if (this.transitioning) return; const open = (globalThis as any).__openMyDrops; if (open) open() }) }
  }

  /**
   * Re-enables only the start-card control that is cloned from the shutter.
   * Opening MY DROPS temporarily hides the whole start card, and the red
   * shutter cleanup can also disable the cloned root.  Restoring this explicit
   * reference keeps the MY DROPS button available after pressing BACK.
   */
  private restoreMyDropsStartControl(): void {
    if (this.myDropsButton) {
      this.myDropsButton.enabled = true
      const interactable = this.myDropsButton.getComponent(Interactable.getTypeName()) as Interactable
      if (interactable) interactable.enabled = true
    }
    if (this.myDropsButtonLabel) this.myDropsButtonLabel.enabled = true
  }

  /** Supabase JSON columns may be delivered as an object or serialized JSON. */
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

  private showMyDrops(drops: any[], reactions: number): void {
    // Guard before touching either screen. A delayed button callback must not
    // be able to mutate visibility while another transition is in progress.
    if (this.transitioning) return
    this.transitioning = true
    // MY DROPS is a standalone screen: hide the camera shutter and any
    // inherited red shutter visual so it cannot appear over the list.
    this.setCameraUi(false)
    // The red dot seen on this screen comes from the runtime shutter visual
    // that is attached to the camera button.  Hide the visual object (and its
    // cloned descendants) while MY DROPS is open, without disabling any of
    // the card/list renderers.
    const hideRed = (root: SceneObject): void => {
      if (!root) return

      // The camera shutter is created at runtime and can be either the
      // SceneObject itself or a child of a cloned button.  The previous
      // implementation only inspected children, so a cloned root could leave
      // its red RenderMeshVisual visible over the MY DROPS list.  Inspect the
      // current object first, then recurse through every descendant.
      const objectName = root.name || ""
      // Only hide the red shutter/cursor visuals.  Do not use a broad
      // "Captured Photo" name match here: the captured image is a valid
      // renderer that must remain untouched when the user returns to camera.
      let shouldHide = objectName === "Camera Shutter Visual" ||
        objectName === "Photo Shutter Visual" ||
        objectName === "Camera Shutter" ||
        objectName === "Shutter Visual"

      const rounded = root.getComponent(RoundedRectangle.getTypeName()) as any
      if (rounded && rounded.backgroundColor) {
        const color = rounded.backgroundColor
        // Also catch an unnamed/copied shutter visual by its red material.
        if (color.x > 0.75 && color.y < 0.25 && color.z < 0.25) shouldHide = true
      }

      const mesh = root.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
      if (mesh) {
        const material = mesh.getMaterial(0)
        const baseColor = material && (material.mainPass as any).baseColor
        if (baseColor && baseColor.x > 0.75 && baseColor.y < 0.25 && baseColor.z < 0.25) shouldHide = true
      }

      // A copied button may expose its red background as Text/Background or
      // another visual component instead of RoundedRectangle/RenderMeshVisual.
      // Detect that material too, while leaving all non-red MY DROPS content
      // intact.
      const text = root.getComponent("Component.Text") as Text
      if (text && text.backgroundSettings && text.backgroundSettings.enabled) {
        const textBg = text.backgroundSettings.fill && text.backgroundSettings.fill.color
        if (textBg && textBg.x > 0.75 && textBg.y < 0.25 && textBg.z < 0.25) shouldHide = true
      }

      if (shouldHide) {
        root.enabled = false
        if (mesh) mesh.enabled = false
        if (rounded) rounded.enabled = false
        const image = root.getComponent("Component.Image") as Image
        if (image) image.enabled = false
        console.log("[MyDrops] hidden red visual: " + objectName)
      }

      for (let i=0; i<root.getChildrenCount(); i++) hideRed(root.getChild(i))
    }
    // These two controls are cloned from the shutter only to reuse its
    // collider/interactable. Strip every inherited visual child from the
    // clones so a runtime-created red shutter circle cannot be rendered on
    // this screen. Their root collider and Interactable are preserved.
    const stripCopiedVisualChildren = (root: SceneObject): void => {
      if (!root) return
      while (root.getChildrenCount() > 0) root.getChild(0).destroy()
    }
    // The real shutter lives outside MY DROPS but shares the same head-locked
    // space.  Disable that source explicitly as well as its clone descendants;
    // otherwise its runtime red visual can remain visible over the list even
    // when the MY DROPS root itself is clean.  It is restored by setCameraUi()
    // when returning to the camera screen.
    const shutterSourceForMyDrops = this.findChild("Photo Shutter Button")
    if (shutterSourceForMyDrops) {
      shutterSourceForMyDrops.enabled = false
      hideRed(shutterSourceForMyDrops)
    }
    // Runtime-created shutter visuals can also be siblings of the source
    // button (or descendants of another cloned control). Sweep the camera
    // root once while MY DROPS is opening so no red dot remains over the list.
    // `hideRed` only disables matching red visuals; it never changes the
    // panel, list rows, photo renderers, or button callbacks.
    hideRed(this.cameraObject)
    if (this.myDropsPanel) hideRed(this.myDropsPanel)
    if (this.myDropsBackButton) this.myDropsBackButton.getTransform().setLocalPosition(new vec3(0, -8.0, 2))
    if (this.myDropsPanel) for (let i=0; i<this.myDropsPanel.getChildrenCount(); i++) { const c=this.myDropsPanel.getChild(i); if (c.name === "MY DROPS Back Label" || c.name === "MY DROPS Back Visual" || c.name === "MY DROPS Back Blue Visual") { c.getTransform().setLocalPosition(new vec3(0, -8.0, c.name.indexOf("Visual") >= 0 ? 2.5 : 2.2)); if (c.name === "MY DROPS Back Blue Visual") c.enabled = true } }
    if (!this.myDropsPanel) {
      this.myDropsPanel = global.scene.createSceneObject("My Drops Panel")
      this.myDropsPanel.setParent(this.cameraObject)
      this.myDropsPanel.getTransform().setLocalPosition(new vec3(0, 5, -55))
      this.myDropsPanel.getTransform().setLocalScale(new vec3(1.18, 1.18, 1.18))
      const bg = this.cameraObject.copySceneObject(this.findChild("Photo Shutter Button")); bg.name="MY DROPS White Background"; bg.setParent(this.myDropsPanel); bg.getTransform().setLocalPosition(new vec3(0, -3.3, 0)); bg.getTransform().setLocalScale(new vec3(1, 1, 1)); bg.getComponents("Component.ScriptComponent").forEach((s:ScriptComponent)=>s.enabled=false); stripCopiedVisualChildren(bg); const v = bg.getComponent("Component.RenderMeshVisual") as RenderMeshVisual; if (v) v.enabled=false; const bgCollider = bg.getComponent("Physics.ColliderComponent") as any; if (bgCollider) bgCollider.enabled=false; this.myDropsBackground = bg
      const hideShutter = (root: SceneObject): void => { for (let i=0;i<root.getChildrenCount();i++) { const c=root.getChild(i); if (c.name === "Camera Shutter Visual") c.enabled=false; hideShutter(c) } }; hideShutter(bg)
      // Keep the card balanced around the title, rows, and BACK control:
      // 17 wide x 15.5 high, centered on the content at y=-3.3.
      const rounded = bg.createComponent(RoundedRectangle.getTypeName()) as any; rounded.size = new vec2(17, 15.5); rounded.cornerRadius = 1.15; rounded.backgroundColor = new vec4(0.96,0.94,0.88,1); rounded.renderOrder = 1; rounded.initialize(); if (rounded.renderMeshVisual && rounded.renderMeshVisual.mainPass) { rounded.renderMeshVisual.mainPass.depthTest = false; rounded.renderMeshVisual.mainPass.depthWrite = false } bg.enabled=true
      const backSource = this.startButton || this.findChild("Photo Shutter Button")
      this.myDropsBackButton = this.cameraObject.copySceneObject(backSource); this.myDropsBackButton.name="MY DROPS Back Button"; this.myDropsBackButton.setParent(this.myDropsPanel); this.myDropsBackButton.getTransform().setLocalPosition(new vec3(0,-8.0,2)); this.myDropsBackButton.getTransform().setLocalScale(new vec3(1.2,0.9,0.6)); this.myDropsBackButton.getComponents("Component.ScriptComponent").forEach((s:ScriptComponent)=>s.enabled=false); stripCopiedVisualChildren(this.myDropsBackButton); const backVisual=this.myDropsBackButton.getComponent("Component.RenderMeshVisual") as RenderMeshVisual; if(backVisual) backVisual.enabled=false; hideRed(this.myDropsBackButton); const backLabel=global.scene.createSceneObject("MY DROPS Back Label"); backLabel.setParent(this.myDropsPanel); backLabel.getTransform().setLocalPosition(new vec3(0,-8.0,2.2)); const bt=backLabel.createComponent("Component.Text") as Text; bt.text="BACK"; bt.size=18; bt.renderOrder=50; bt.textFill.color=new vec4(1,1,1,1); const backInteractable=this.myDropsBackButton.getComponent(Interactable.getTypeName()) as Interactable; if(backInteractable) { const backCollider=this.myDropsBackButton.getComponent("Physics.ColliderComponent") as any; if(backCollider) backInteractable.colliders=[backCollider] as any; backInteractable.enabled=true; let returned=false; const returnHome=()=>{ if(returned || this.transitioning) return; returned=true; console.log("[MyDrops] BACK pressed"); this.transitioning=true; this.setRootInteractables(this.myDropsPanel,false); this.setRootInteractables(this.panel,false); this.setTransitionOpacity(this.panel,0); this.panel.getTransform().setLocalScale(new vec3(0.96,0.96,0.96)); this.animateScale(this.myDropsPanel, this.myDropsPanel.getTransform().getLocalScale(), new vec3(0.96,0.96,0.96), 0.16, 1, 0, () => { this.myDropsPanel.enabled=false; this.panel.enabled=true; this.animateScale(this.panel, new vec3(0.96,0.96,0.96), new vec3(1,1,1), 0.16, 0, 1, () => { this.setRootInteractables(this.panel,true); this.transitioning=false; returned=false }) }) }; backInteractable.onTriggerStart.add(returnHome); backInteractable.onTriggerEnd.add(returnHome) }
    }
    // Run the same cleanup after the panel has been built so a runtime clone
    // created from the shutter cannot leave a red child behind on first open.
    hideRed(this.myDropsPanel)
    const oldBackVisual = this.myDropsBackButton ? this.myDropsBackButton.getComponent("Component.RenderMeshVisual") as RenderMeshVisual : null
    if (oldBackVisual) {
      const m = oldBackVisual.getMaterial(0).clone()
      m.mainPass.baseColor = new vec4(0.31, 0.486, 1, 1)
      m.mainPass.blendMode = BlendMode.Disabled
      oldBackVisual.clearMaterials(); oldBackVisual.addMaterial(m)
      oldBackVisual.renderOrder = 20
      ;(oldBackVisual as any).depthTest = false
      // The cloned shutter mesh is only an interaction source; rendering it
      // here produced the dark rectangular patch seen behind BACK. The
      // dedicated rounded visual below is the sole visible button surface.
      oldBackVisual.enabled = false
    }
    if (this.myDropsBackButton) {
      const back = this.myDropsBackButton.getComponent(Interactable.getTypeName()) as Interactable
      const collider = this.myDropsBackButton.getComponent("Physics.ColliderComponent") as any
      // The cloned Interactable is registered by SIK when enabled. Keep its
      // collider reference local and avoid importing InteractionManager here;
      // this controller must compile even when SIK's internal source map is
      // not exposed during script compilation.
      if (back && collider) { back.colliders = [collider] as any; back.enabled = true; console.log("[MyDrops] BACK collider assigned=" + collider.getSceneObject().name) }
    }
    if (this.myDropsBackButton && !this.myDropsBackVisualCreated) {
      const blue = global.scene.createSceneObject("MY DROPS Back Blue Visual"); blue.setParent(this.myDropsPanel); blue.getTransform().setLocalPosition(new vec3(0,-8.0,2.5)); blue.getTransform().setLocalScale(new vec3(1.2,0.9,0.6)); const roundedBlue=blue.createComponent(RoundedRectangle.getTypeName()) as any; roundedBlue.size=new vec2(4,0.9); roundedBlue.cornerRadius=0.32; roundedBlue.backgroundColor=new vec4(0.31,0.486,1,1); roundedBlue.renderOrder=30; roundedBlue.initialize();
      this.myDropsBackVisualCreated = true
    }
    // Also disable the original camera button root while this screen is
    // visible.  This prevents its runtime red shutter indicator from leaking
    // through the MY DROPS panel, while the existing back button remains
    // independently interactive.
    const shutterSource = this.findChild("Photo Shutter Button")
    if (shutterSource) {
      shutterSource.enabled = false
      console.log("[MyDrops] camera shutter visual hidden")
    }
    for (let i=0;i<this.myDropsPanel.getChildrenCount();i++) { const c=this.myDropsPanel.getChild(i); if (c.name.indexOf("My Drop Row")===0) c.destroy() }
    const title = global.scene.createSceneObject("My Drop Row Title"); title.setParent(this.myDropsPanel); title.getTransform().setLocalPosition(new vec3(0,0.6,2)); const t=title.createComponent("Component.Text") as Text; t.text="MY DROPS"; t.size=40; t.renderOrder=50; t.depthTest=false; t.textFill.color=new vec4(0.14,0.1,0.08,1)
    if (!drops.length) { const e=global.scene.createSceneObject("My Drop Row Empty"); e.setParent(this.myDropsPanel); e.getTransform().setLocalPosition(new vec3(0,0.2,1)); const et=e.createComponent("Component.Text") as Text; et.text="Leave your first Drop"; et.size=22; et.textFill.color=new vec4(0.14,0.1,0.08,1) }
    drops.slice(0,5).forEach((d,i)=>{ const o=global.scene.createSceneObject("My Drop Row "+i); o.setParent(this.myDropsPanel); o.getTransform().setLocalPosition(new vec3(0,-1.2-i*1.45,2)); const x=o.createComponent("Component.Text") as Text; const realCounts:any=this.normalizeReactionCounts((d as any).reaction_counts); const love=Number(this.simulatedLove)||0; const funny=Number(this.simulatedFunny)||0; const wow=Number(this.simulatedWow)||0; const c:any=this.simulateMyDropReactions ? {love:Math.max(0,Math.floor(love)+(i%2)), funny:Math.max(0,Math.floor(funny)+((i+1)%2)), wow:Math.max(0,Math.floor(wow)+(i%3===0?1:0))} : realCounts; const total=Object.keys(c).reduce((n,k)=>n+(Number(c[k])||0),0); x.text=new Date(d.created_at).toLocaleDateString()+"  •  reactions: "+total; x.size=19; x.renderOrder=50; x.depthTest=false; x.textFill.color=new vec4(0.14,0.1,0.08,1) })
    if (this.simulateMyDropReactions) console.log("[MyDrops] Inspector reaction simulation active (local preview only)")
    this.tuneMyDropsBackground()
    // Build the destination while it remains disabled. The current panel is
    // the only visible screen during the complete exit animation.
    this.myDropsPanel.enabled = false
    this.myDropsPanel.getTransform().setLocalScale(new vec3(0.96,0.96,0.96))
    // Keep the destination visuals fully initialized while the panel is
    // disabled.  RoundedRectangle/Text setters are live only on their
    // initialized components; leaving the destination at alpha 0 here can
    // make the whole MY DROPS card remain invisible after hand-off.
    this.restoreMyDropsVisuals()
    if (this.myDropsBackground) this.myDropsBackground.enabled = true
    this.animateScale(this.panel, this.panel.getTransform().getLocalScale(), new vec3(0.96,0.96,0.96), 0.16, 1, 0, () => {
      this.panel.enabled = false
      this.myDropsPanel.enabled = true
      // Restore every visual at the exact moment the destination becomes
      // active.  This deliberately does not touch the camera, Supabase data,
      // or any of the existing button/collider wiring.
      this.restoreMyDropsVisuals()
      // A copied shutter visual can be re-enabled by its runtime component
      // when the destination panel is enabled. Run the cleanup once more at
      // the hand-off point (and one frame later) so the red dot cannot leak
      // into the MY DROPS list.
      hideRed(this.myDropsPanel)
      const cleanupRedVisual = this.createEvent("DelayedCallbackEvent")
      cleanupRedVisual.bind(() => {
        hideRed(this.myDropsPanel)
        const shutter = this.findChild("Photo Shutter Button")
        if (shutter) { shutter.enabled = false; hideRed(shutter) }
        // Re-sweep the camera root after the hand-off as well.  The shutter
        // component can lazily recreate its visual on the first enabled
        // frame, so cleaning only the source reference is not sufficient.
        hideRed(this.cameraObject)
      })
      cleanupRedVisual.reset(0.04)
      this.setRootInteractables(this.myDropsPanel, false)
      // The outgoing start-card fade provides the transition.  The MY DROPS
      // destination starts visible (but slightly scaled) so its background
      // and text cannot get stuck at an invisible alpha while entering.
      this.animateScale(this.myDropsPanel, new vec3(0.96,0.96,0.96), new vec3(1,1,1), 0.18, 1, 1, () => { this.restoreMyDropsVisuals(); this.setRootInteractables(this.myDropsPanel, true); this.transitioning = false })
    })
  }

  /**
   * Restores the rendered MY DROPS card after a screen transition.
   *
   * MY DROPS is built at runtime from the working camera-card renderer.  Its
   * root is intentionally disabled during the start-card exit, so every
   * Text/RoundedRectangle component must be explicitly made visible again at
   * the hand-off.  The cloned button mesh remains disabled because the
   * dedicated rounded blue visual is the only BACK surface.
   */
  private restoreMyDropsVisuals(): void {
    const panel = this.myDropsPanel
    if (!panel) return
    // Do not change the screen's activation state while restoring children.
    // The first call happens while the destination is intentionally disabled;
    // the hand-off call happens after it is enabled.
    const panelWasEnabled = panel.enabled

    const restore = (root: SceneObject): void => {
      if (!root) return
      const name = root.name || ""

      const text = root.getComponent("Component.Text") as Text
      if (text) {
        text.enabled = true
        // Keep all MY DROPS copy readable above the card's background mesh,
        // including the empty-state label which has no explicit order when
        // it is first created.
        text.renderOrder = Math.max(text.renderOrder || 0, 50)
        text.depthTest = false
        const color = text.textFill.color
        text.textFill.color = new vec4(color.x, color.y, color.z, 1)
      }

      const rounded = root.getComponent(RoundedRectangle.getTypeName()) as any
      if (rounded) {
        rounded.enabled = true
        const color = rounded.backgroundColor
        if (color) rounded.backgroundColor = new vec4(color.x, color.y, color.z, 1)
        if (typeof rounded.opacity === "number" || rounded.opacity !== undefined) rounded.opacity = 1
      }

      const mesh = root.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
      if (mesh) {
        // The white background and BACK root are interaction-source clones;
        // their visible surfaces are the rounded-rectangle children created
        // above.  Keep those source meshes hidden to avoid a dark patch.
        if (name === "MY DROPS White Background" || name === "MY DROPS Back Button") {
          mesh.enabled = false
        } else {
          mesh.enabled = true
          const material = mesh.getMaterial(0)
          const pass = material && (material.mainPass as any)
          if (pass && pass.opacity !== undefined) pass.opacity = 1
          if (pass && pass.opacityFactor !== undefined) pass.opacityFactor = 1
        }
      }

      const image = root.getComponent("Component.Image") as Image
      if (image) image.enabled = true

      for (let i = 0; i < root.getChildrenCount(); i++) restore(root.getChild(i))
    }

    restore(panel)
    panel.enabled = panelWasEnabled
    if (this.myDropsBackground) {
      this.myDropsBackground.enabled = true
      const backgroundRounded = this.myDropsBackground.getComponent(RoundedRectangle.getTypeName()) as any
      if (backgroundRounded) {
        backgroundRounded.enabled = true
        const color = backgroundRounded.backgroundColor
        if (color) backgroundRounded.backgroundColor = new vec4(color.x, color.y, color.z, 1)
        if (typeof backgroundRounded.opacity === "number" || backgroundRounded.opacity !== undefined) backgroundRounded.opacity = 1
      }
    }
    console.log("[MyDrops] card/background/text visuals restored")
  }

  /** Keeps the MY DROPS card centered around its title, rows, and BACK button. */
  private tuneMyDropsBackground(): void {
    if (!this.myDropsBackground) return
    const transform = this.myDropsBackground.getTransform()
    transform.setLocalPosition(new vec3(0, -3.3, 0))
    transform.setLocalScale(new vec3(1, 1, 1))
    const rounded = this.myDropsBackground.getComponent(RoundedRectangle.getTypeName()) as any
    if (!rounded) return
    rounded.size = new vec2(17, 15.5)
    rounded.cornerRadius = 1.15
    rounded.backgroundColor = new vec4(0.96, 0.94, 0.88, 1)
    rounded.renderOrder = 1
    if (rounded.renderMeshVisual && rounded.renderMeshVisual.mainPass) {
      rounded.renderMeshVisual.mainPass.depthTest = false
      rounded.renderMeshVisual.mainPass.depthWrite = false
    }
    rounded.enabled = true
  }

  /** Places readable/interactable content in front of the card using the actual camera direction. */
  private bringStartContentTowardCamera(background: SceneObject): void {
    if (!this.panel || !background || !this.cameraObject) return
    const cameraPos = this.cameraObject.getTransform().getWorldPosition()
    const cardPos = background.getTransform().getWorldPosition()
    const toCamera = cameraPos.sub(cardPos)
    const length = toCamera.length
    if (length < 0.001) return
    const offset = toCamera.uniformScale(2.0 / length)
    const backgroundName = background.name
    for (let i = 0; i < this.panel.getChildrenCount(); i++) {
      const child = this.panel.getChild(i)
      if (child === background || child.name === "DROP HERE Start Card" || child.name === "Leave A Drop CTA Background") continue
      const t = child.getTransform()
      t.setWorldPosition(t.getWorldPosition().add(offset))
    }
    console.log("[StartCardDebug] content moved toward camera from " + backgroundName + " by 2cm")
  }

  private addText(value: string, x: number, y: number, size: number, name?: string, z: number = 0.5): Text {
    const object = global.scene.createSceneObject(name || value)
    object.setParent(this.panel)
    object.getTransform().setLocalPosition(new vec3(x, y, z))
    const text = object.createComponent("Component.Text") as Text
    text.text = value
    text.size = size
    text.renderOrder = 50
    text.depthTest = false
    text.textFill.color = new vec4(0, 0, 0, 1)
    return text
  }

  private addIcon(texture: Texture, x: number, y: number, name: string): void {
    if (!texture || !this.panel) return
    // This is the original working path: a fresh Image component with the
    // shutter's proven material. Cloning the captured surface copied its
    // disabled/runtime state, which made all three icons disappear.
    const object = global.scene.createSceneObject(name)
    object.setParent(this.panel)
    object.getTransform().setLocalPosition(new vec3(x, y, 1.2))
    object.getTransform().setLocalScale(new vec3(0.70, 0.70, 1))
    const image = object.createComponent("Component.Image") as Image
    const sourceObject = this.findChild("Captured Photo Test Surface") || this.findChild("Photo Shutter Button")
    const source = sourceObject ? (sourceObject.getComponent("Component.Image") as any || sourceObject.getComponent("Component.RenderMeshVisual") as RenderMeshVisual) : null
    let assigned = false
    if (source) {
      const material = source.getMaterial(0).clone()
      material.mainPass.baseTex = texture
      material.mainPass.baseColor = new vec4(1, 1, 1, 1)
      material.mainPass.blendMode = BlendMode.PremultipliedAlpha
      ;(material.mainPass as any).opacity = 1
      image.addMaterial(material)
      image.mainPass.baseTex = texture
      assigned = true
    }
    image.stretchMode = StretchMode.Fit
    image.renderOrder = 100
    image.enabled = true
    object.enabled = true
    console.log("[StartIconDebug] " + name + " created texture=" + !!texture + " material=" + assigned + " enabled=" + object.enabled)
  }

  private createStartButton(): void {
    const shutter = this.findChild("Photo Shutter Button")
    if (!shutter) return
    this.startButton = this.cameraObject.copySceneObject(shutter)
    this.startButton.name = "Daily Spot START Button"
    this.startButton.setParent(this.panel)
    this.startButton.enabled = true
    this.startButton.getTransform().setLocalPosition(new vec3(0, -3.8, 1))
    this.startButton.getTransform().setLocalScale(new vec3(8.4, 1.55, 0.9))
    const scripts = this.startButton.getComponents("Component.ScriptComponent") as ScriptComponent[]
    scripts.forEach((script) => script.enabled = false)
    // Keep the interaction root separate from the visible label.
    const label = this.addText("LEAVE A DROP", 0.65, -3.8, 20, "Leave A Drop Label", 1.1)
    label.textFill.color = new vec4(1, 1, 1, 1)
    this.addIcon(this.iconCamera, -2.05, -3.8, "Leave A Drop Camera Icon")
    const visual = this.startButton.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
    if (visual) {
      const material = visual.getMaterial(0).clone()
      material.mainPass.baseColor = new vec4(0.31, 0.486, 1, 1)
      material.mainPass.blendMode = BlendMode.Disabled
      visual.clearMaterials()
      visual.addMaterial(material)
      visual.renderOrder = 3
      ;(visual as any).depthTest = false
      // Keep the working button visual enabled; the label remains a separate object.
      visual.enabled = false
    }
    const ctaBackground = this.cameraObject.copySceneObject(shutter)
    ctaBackground.name = "CTA Visual"
    ctaBackground.setParent(this.panel)
    ctaBackground.enabled = true
    ctaBackground.getTransform().setLocalPosition(new vec3(0, -3.8, 0.7))
    ctaBackground.getTransform().setLocalScale(new vec3(3.3, 1.7, 1))
    ctaBackground.getComponents("Component.ScriptComponent").forEach((s: ScriptComponent) => s.enabled = false)
    const ctaVisual = ctaBackground.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
    if (ctaVisual) { const m = ctaVisual.getMaterial(0).clone(); m.mainPass.baseColor = new vec4(0.31, 0.486, 1, 1); m.mainPass.blendMode = BlendMode.Disabled; ctaVisual.clearMaterials(); ctaVisual.addMaterial(m); ctaVisual.renderOrder = 2; ctaVisual.enabled = false }
    const roundedCta = ctaBackground.createComponent(RoundedRectangle.getTypeName()) as any
    roundedCta.enabled = false
    // The CTA root keeps its proven transform/collider. A compensating child
    // makes the visual capsule's corners circular instead of being stretched
    // by the root's 3.3 x 1.7 scale.
    const ctaVisualRoot = global.scene.createSceneObject("CTA Rounded Visual")
    ctaVisualRoot.setParent(ctaBackground)
    ctaVisualRoot.getTransform().setLocalPosition(new vec3(0, 0, 0.08))
    ctaVisualRoot.getTransform().setLocalScale(new vec3(1 / 3.3, 1 / 1.7, 1))
    const roundedCtaVisual = ctaVisualRoot.createComponent(RoundedRectangle.getTypeName()) as any
    roundedCtaVisual.size = new vec2(5.94, 1.7)
    roundedCtaVisual.cornerRadius = 0.85
    roundedCtaVisual.backgroundColor = new vec4(0.04, 0.25, 0.95, 1)
    roundedCtaVisual.renderOrder = 4
    roundedCtaVisual.initialize()
    console.log("[StartCardDebug] rounded CTA created radius=0.5 enabled=" + ctaBackground.enabled)
    const interactable = this.startButton.getComponent(Interactable.getTypeName()) as Interactable
    if (interactable) {
      interactable.enabled = true
      const originalScale = this.startButton.getTransform().getLocalScale()
      interactable.onTriggerStart.add(() => {
        this.startButton.getTransform().setLocalScale(originalScale.uniformScale(0.92))
        const release = this.createEvent("DelayedCallbackEvent")
        release.bind(() => this.startButton.getTransform().setLocalScale(originalScale))
        release.reset(0.10)
      })
      interactable.onTriggerEnd.add(() => this.startButton.getTransform().setLocalScale(originalScale))
      interactable.onTriggerStart.add(() => {
        if (this.transitioning) return
        const advance = this.createEvent("DelayedCallbackEvent")
        advance.bind(() => this.startExperience())
        advance.reset(0.15)
      })
    }
    console.log("[StartCardDebug] CTA verified position=" + this.startButton.getTransform().getLocalPosition().toString() + " scale=" + this.startButton.getTransform().getLocalScale().toString() + " visualScale=" + ctaBackground.getTransform().getLocalScale().toString())
  }

  private startExperience(): void {
    if (this.started || this.transitioning) return
    this.started = true
    this.transitioning = true
    if (!this.panel) { this.transitioning = false; return }
    // Keep every other screen fully inactive while the start card exits.
    // This prevents a camera/My Drops root from rendering over the card during
    // the outgoing animation or during a delayed callback race.
    if (this.myDropsPanel) {
      this.setRootInteractables(this.myDropsPanel, false)
      this.myDropsPanel.enabled = false
    }
    this.setCameraUi(false)
    this.setRootInteractables(this.panel, false)
    const normal = this.panel.getTransform().getLocalScale()
    this.animateScale(this.panel, normal, new vec3(normal.x * 0.96, normal.y * 0.96, normal.z * 0.96), 0.16, 1, 0, () => {
      this.panel.enabled = false
      // Only after the outgoing screen is fully disabled do we reveal the
      // prepared camera screen. Restore its visuals immediately so the camera
      // flow keeps the same reliable behavior as before the transition work.
      this.setCameraUi(true)
      const cameraRoots = ["Floating Live Camera Preview", "Photo Shutter Button", "Captured Photo Test Surface"]
      cameraRoots.forEach((name) => {
        const object = this.findChild(name)
        if (!object) return
        this.setTransitionOpacity(object, 1)
        this.setRootInteractables(object, false)
        object.enabled = true
      })
      // Keep camera input gated until its screen is completely ready and the
      // entry hand-off has completed.
      const enableCameraInput = this.createEvent("DelayedCallbackEvent")
      enableCameraInput.bind(() => {
        cameraRoots.forEach((name) => {
          const object = this.findChild(name)
          if (object) this.setRootInteractables(object, true)
        })
        this.started = false
        this.transitioning = false
      })
      enableCameraInput.reset(0.18)
    })
  }

  /** Small stepped transition used for screen changes. */
  private animateScale(object: SceneObject, from: vec3, to: vec3, duration: number, opacityFrom: number = 1, opacityTo: number = 1, done?: () => void): void {
    if (!object) { if (done) done(); return }
    const steps = 7
    let step = 0
    object.getTransform().setLocalScale(from)
    const tick = (): void => {
      step++
      const t = Math.min(1, step / steps)
      const eased = t * t * (3 - 2 * t)
      this.setTransitionOpacity(object, opacityFrom + (opacityTo - opacityFrom) * eased)
      object.getTransform().setLocalScale(new vec3(
        from.x + (to.x - from.x) * eased,
        from.y + (to.y - from.y) * eased,
        from.z + (to.z - from.z) * eased
      ))
      if (step >= steps) { if (done) done(); return }
      const next = this.createEvent("DelayedCallbackEvent")
      next.bind(tick)
      next.reset(duration / steps)
    }
    const first = this.createEvent("DelayedCallbackEvent")
    first.bind(tick)
    first.reset(duration / steps)
  }

  private setTransitionOpacity(root: SceneObject, alpha: number): void {
    if (!root) return
    const text = root.getComponent("Component.Text") as Text
    if (text) { const c = text.textFill.color; text.textFill.color = new vec4(c.x, c.y, c.z, alpha) }
    const rounded = root.getComponent(RoundedRectangle.getTypeName()) as any
    if (rounded && rounded.backgroundColor) { const c = rounded.backgroundColor; rounded.backgroundColor = new vec4(c.x, c.y, c.z, alpha) }
    const visual = root.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
    if (visual) { const pass = visual.getMaterial(0).mainPass as any; if (pass && pass.opacity !== undefined) pass.opacity = alpha }
    for (let i = 0; i < root.getChildrenCount(); i++) this.setTransitionOpacity(root.getChild(i), alpha)
  }

  /** Temporarily gates all SIK interactables below a screen root during transitions. */
  private setRootInteractables(root: SceneObject, enabled: boolean): void {
    if (!root) return
    // The start card is hidden while MY DROPS is open.  When BACK restores
    // the card, explicitly re-enable the persistent MY DROPS control too;
    // its interaction source is a cloned shutter object and can otherwise
    // remain disabled after the screen transition.
    if (root === this.panel && enabled) this.restoreMyDropsStartControl()
    const interactable = root.getComponent(Interactable.getTypeName()) as Interactable
    if (interactable) interactable.enabled = enabled
    for (let i = 0; i < root.getChildrenCount(); i++) this.setRootInteractables(root.getChild(i), enabled)
  }

  private setCameraUi(enabled: boolean): void {
    if (!enabled && this.panel && !this.transitioning) this.setTransitionOpacity(this.panel, 1)
    const names = ["Floating Live Camera Preview", "Photo Shutter Button", "Captured Photo Test Surface"]
    names.forEach((name) => {
      const object = this.findChild(name)
      if (object) object.enabled = enabled
    })
    // The MY DROPS screen hides the shutter visual while its source button is
    // disabled. Restore that visual only on the real camera button when the
    // camera screen is shown again; never walk the whole camera hierarchy or
    // cloned MY DROPS controls would be made visible as well.
    if (enabled) {
      const shutter = this.findChild("Photo Shutter Button")
      if (shutter) {
        const restoreShutterVisual = (root: SceneObject): void => {
          for (let i = 0; i < root.getChildrenCount(); i++) {
            const child = root.getChild(i)
            if (child.name === "Camera Shutter Visual") child.enabled = true
            restoreShutterVisual(child)
          }
        }
        restoreShutterVisual(shutter)
      }
    }
    if (!enabled && this.cameraObject) {
      const hide = (root: SceneObject): void => {
        for (let i = 0; i < root.getChildrenCount(); i++) {
          const child = root.getChild(i)
          if (child.name === "Camera Shutter Visual") child.enabled = false
          hide(child)
        }
      }
      hide(this.cameraObject)
    }
  }

  private findChild(name: string): SceneObject {
    if (!this.cameraObject) return null
    for (let i = 0; i < this.cameraObject.getChildrenCount(); i++) {
      const child = this.cameraObject.getChild(i)
      if (child.name === name) return child
    }
    return null
  }
}
