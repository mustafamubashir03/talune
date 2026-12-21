# TaviBook

TaviBook is a source-grounded research, learning and study workspace. Add documents, websites, lectures and notes, then turn them into grounded explanations, conversations and study artifacts.

## Development

```bash
pnpm install
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

Local development uses the filesystem storage adapter by default. Production uses private Backblaze B2 object storage and fails closed when it is not configured.

## Checks

```bash
npx tsc --noEmit
pnpm lint
npx vitest run --exclude='eval/**'
pnpm build
```

## Documentation

- [Brand specification](docs/brand/tavibook-brand.md)
- [Naming review](docs/brand/naming-review.md)
- [Architecture audit](docs/architecture-audit.md)
- [Deployment readiness](docs/deployment-readiness.md)
- [Technical documentation](DOCUMENTATION.md)
