# Kitchen

**A TypeScript SDK for turning user requests into validated, executable workflows.**

Kitchen lets an application ask for missing information, bind a reusable workflow to real data sources and delivery targets, and inspect the plan before running it. The same plan drives execution, graph rendering, and TypeScript export.

[SDK reference](packages/sdk/README.md) · [Connector guide](packages/sdk/SOURCE-SINK.md) · [Runnable example](examples/custom.ts) · [Flow demo](apps/demo/README.md)

![Flow showing a successful four-step Kitchen SDK run, generated TypeScript, and the execution log](docs/flow-runtime.png)

*The Kitchen SDK running inside Flow with sample inventory and a fixture planner. With 3 units on hand and a target of 12, the workflow logs a local reorder request for 9 units.*

## Try the SDK in a minute

Use Node.js 22.13+ and npm. The example runs locally with a deterministic planner and an in-memory inventory. It needs no API keys or browser.

```sh
git clone https://github.com/roycncn/Kitchen.git
cd Kitchen
npm ci
npm run build -w @flow-kitchen/sdk
npm run example
```

The [example](examples/custom.ts) asks for a SKU, a stock threshold, and two connections. It reads three units in stock against a minimum of five. Running the workflow twice creates one reorder request because the sink uses a business key.

## How it works

| Concept | Role |
| --- | --- |
| **Recipe** | A reusable method with typed questions, source and sink slots, and quality rules. |
| **Cook** | The compiler resolves bindings, asks for missing values, then validates a proposed graph. |
| **Dish** | A versioned plan with concrete bindings, dependencies, conditions, and input references. |
| **Serve** | The runtime executes the Dish against a registry supplied by the host application. |
| **Run** | A record of step status, outputs, errors, and delivery receipts. |

### Compile a request in your application

Supply a structured model and a registry of operations your application allows. This function leaves the decision to execute with the caller.

```ts
import {
  KitchenCompiler, KitchenRuntime,
  type Registry, type StructuredModel,
} from '@flow-kitchen/sdk';

export function kitchen(model: StructuredModel, registry: Registry) {
  const compiler = new KitchenCompiler(model, registry);
  const runtime = new KitchenRuntime(registry);

  return async function prepare(request: string) {
    const result = await compiler.cook(request);
    if (result.status === 'questions') return result;

    const { dish, graph, code } = result;
    return { status: 'ready' as const, dish, graph, code,
      run: () => runtime.serve(dish) };
  };
}
```

For example, a user might ask, “Read SKU-42 from the warehouse and log a reorder if fewer than five units remain.” The model can reference registered capabilities. Kitchen checks dependencies, known field paths, input types, and required bindings. The host owns credentials, authorization, and decisions about external delivery.

A validated plan can still express the wrong business rule. Review thresholds, dates, and destinations before running it. For historical replay, bind a source with point-in-time observations. The runtime simulates sink delivery during replay.

## Packages

| Workspace | Use it for |
| --- | --- |
| [@flow-kitchen/sdk](packages/sdk) | Compiler, runtime, typed connectors, graph export, and replay. The Node entry point adds SQLite and model adapters. |
| [@flow-kitchen/sources](packages/sources) | Optional FMP and SEC API catalog, bounded requests, and streams. |
| [@flow-kitchen/react](packages/react) | Optional workflow visualization and step inspection. |

The packages are developed as npm workspaces. To try the SDK in another project, build it and run `npm pack -w @flow-kitchen/sdk`. Install the resulting tarball in the consuming project.

## Flow demo

[Flow](apps/demo/README.md) is an example host for the SDK. It combines a conversation UI, a workflow canvas, and a server with optional market data adapters. Run `npm run demo` and open [localhost](http://127.0.0.1:5173). Generating plans in chat requires a configured model. The SDK runs independently of this app.

## Development

```sh
npm run check
npm run test:monitor
npx playwright install chromium
npm run test:e2e
```

See [Contributing](CONTRIBUTING.md), [Security](SECURITY.md), and the [Apache 2.0 license](LICENSE).
