/** Image budgets are provider-independent; they are not model token estimates. */
export const imageLimits = {
  dimension: 1024,
  pixels: 786432,
  bytes: 1024 * 1024,
};
export interface BoardImagePlan {
  bounds: { x: number; y: number; width: number; height: number };
  width: number;
  height: number;
  scale: number;
}
