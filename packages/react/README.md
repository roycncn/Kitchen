# @flow-kitchen/react

Optional React 19+ components for Flow Kitchen. Apache-2.0.

```tsx
import { KitchenCanvas } from '@flow-kitchen/react';
import '@flow-kitchen/react/style.css';
<KitchenCanvas dish={dish} run={run} onServe={serve} onExtract={extract} />;
```

The host owns compilation, execution and storage. The component displays the same Dish and Run used by the SDK; no model credentials or runtime server dependency is required.

The canvas lays out the DAG by dependency depth and renders every `dependsOn` edge, including forks and joins. It supports drag-to-pan, zoom, fit-to-view and node inspection. Layout is presentation only; it does not rewrite the Dish or claim arbitrary graph editing. Host `Run` updates change node states without replacing the executable graph.
