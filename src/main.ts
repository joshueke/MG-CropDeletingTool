import { installPageWebSocketHook } from "./hooks/wsHook";
import { installFarmSystemsCapture } from "./core/farmSystems";
import { mountCropDeleterUI } from "./ui/panel";

(function () {
  "use strict";

  installPageWebSocketHook();
  installFarmSystemsCapture();
  mountCropDeleterUI();
})();
