declare module "aladin-lite" {
  export type Survey = { setOpacity(value: number): void };
  export type Overlay = { addFootprints(shapes: unknown[]): void; removeAll(): void; show(): void; hide(): void };
  export type Aladin = {
    getRaDec(): [number, number];
    getFov(): [number, number];
    getSize(): [number, number];
    pix2world(x: number, y: number): [number, number] | undefined;
    gotoRaDec(ra: number, dec: number): void;
    animateToRaDec(ra: number, dec: number, seconds: number): void;
    stopAnimation(): void;
    setFoV(fov: number): void;
    zoomToFoV(fov: number, seconds: number): void;
    setFoVRange(min: number, max: number): void;
    on(event: "positionChanged", callback: (position: { ra: number; dec: number }) => void): void;
    on(event: "zoomChanged", callback: (fov: number) => void): void;
    setOverlayImageLayer(survey: Survey, name: string): Survey;
    removeImageLayer(name: string): void;
    addOverlay(overlay: Overlay): void;
    showCooGrid(): void;
    hideCooGrid(): void;
  };
  const A: {
    init: Promise<void>;
    aladin(element: HTMLElement, options: Record<string, unknown>): Aladin;
    imageHiPS(url: string, options?: Record<string, unknown>): Survey;
    graphicOverlay(options: Record<string, unknown>): Overlay;
    polygon(points: [number, number][]): { isInStroke(): boolean; select(): void };
  };
  export default A;
}
