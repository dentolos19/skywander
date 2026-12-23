declare module "aladin-lite" {
  export type Survey = {
    setOpacity(value: number): void;
    setColormap(colormap: string, options?: { stretch?: string; reversed?: boolean }): void;
    setCuts(low: number, high: number): void;
    setBlendingConfig(additive?: boolean): void;
  };
  export type Catalog = {
    addSources(sources: unknown[]): void;
    drawSourceLabel(
      source: { data: { name?: string }; isShowing: boolean; x?: number; y?: number },
      context: CanvasRenderingContext2D,
    ): void;
    hide(): void;
    removeAll(): void;
    show(): void;
    updateShape(options?: Record<string, unknown>): void;
  };
  export type Overlay = { addFootprints(shapes: unknown[]): void; removeAll(): void; show(): void; hide(): void };
  export type Aladin = {
    contextMenu: { _show(): void };
    getRaDec(): [number, number];
    getFov(): [number, number];
    getSize(): [number, number];
    pix2world(x: number, y: number): [number, number] | undefined;
    world2pix(ra: number, dec: number): [number, number] | null;
    gotoRaDec(ra: number, dec: number): void;
    animateToRaDec(ra: number, dec: number, seconds: number): void;
    stopAnimation(): void;
    setFoV(fov: number): void;
    zoomToFoV(fov: number, seconds: number): void;
    setFoVRange(min: number, max: number): void;
    setProjection(projection: "AIT" | "SIN"): void;
    on(event: "positionChanged", callback: (position: { ra: number; dec: number }) => void): void;
    on(event: "zoomChanged", callback: (fov: number) => void): void;
    on(event: "click", callback: (position: { ra: number; dec: number; isDragging: boolean }) => void): void;
    setOverlayImageLayer(survey: Survey, name: string): Survey;
    removeImageLayer(name: string): void;
    addColormap(name: string, colors: readonly string[]): void;
    addOverlay(overlay: Overlay): void;
    addCatalog(catalog: Catalog): void;
    showCooGrid(): void;
    hideCooGrid(): void;
  };
  const A: {
    init: Promise<void>;
    aladin(element: HTMLElement, options: Record<string, unknown>): Aladin;
    imageHiPS(url: string, options?: Record<string, unknown>): Survey;
    image(url: string, options?: Record<string, unknown>): Survey;
    graphicOverlay(options: Record<string, unknown>): Overlay;
    polygon(points: [number, number][]): { isInStroke(): boolean; select(): void };
    polyline(points: [number, number][], options?: Record<string, unknown>): { isInStroke(): boolean; select(): void };
    catalog(options: Record<string, unknown>): Catalog;
    source(ra: number, dec: number, data?: Record<string, unknown>): unknown;
    Utils: {
      Sesame: {
        resolveAstronomicalName(
          name: string,
          success: (position: { ra: number; dec: number }) => void,
          error: (error: unknown) => void,
        ): void;
      };
    };
  };
  export default A;
}
