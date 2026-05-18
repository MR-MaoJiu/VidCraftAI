/// <reference types="vite/client" />

import type { VidCraftApi } from "../shared/types";

declare global {
  interface Window {
    vidcraft?: VidCraftApi;
  }
}
