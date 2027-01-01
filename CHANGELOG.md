# Changelog

All notable changes to AgentifUI will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.4.0] - 2027-01-01

Unified Agent Experience & Enterprise Governance

### Added

- Shared chat and execution views for supported Dify and LangChain applications, with explicitly negotiated AG-UI, optional LangChain human confirmation, and report or CSV delivery on compatible assistants.
- Saved-message search with in-context highlighting and browser-local reading-position recovery for long conversations.
- Administrative audit records, session revocation, and read-only task investigation.
- Group quotas and application-level defaults and overrides for individual users. Administrators can trace usage, blocked submissions and quota changes.
- Server-managed execution for selected Dify workflows. Reopen a saved task to check progress after leaving the page without submitting it again.
- Application configuration checks and capability-aware attachment controls for compatible Dify and LangChain applications.
- Public documentation covering self-hosting, administration, users, Agent integrations, and contribution.

### Changed

- Use common chat layouts for supported applications while keeping their own input limits, execution semantics, and persistence paths.
- Edit supported text requests inline. The revised conversation is presented in place; the upstream receives a new request, not a rewritten message or an independent branch.
- Improve mobile language selection, authentication feedback, keyboard navigation, group permission selection and file-specific attachment controls.
- Keep edited page drafts when saving fails, make discarding changes explicit, and serve published managed Home/About images without making the storage bucket public.
- Check native Dify input settings before submission and use same-origin attachment previews with access tied to eligible history references.

### Fixed

- Align history access checks for deleted conversations and applications a user can no longer access.
- Return to the newest messages from a search hit without restoring the previous reading position.
- Keep unconfirmed LangChain execution outcomes unknown and label error counts by their actual aggregation period.
- Ignore incomplete Dify stream frames at disconnect, distinguish unavailable applications from failed requests, and retain failed history selections for retry.
- Tighten attachment authorization, redact API errors and correct SSO return handling behind reverse proxies.
- Check the PM2 rollback directory against the live release; document when to pause content edits during a Docker upgrade.

### Upgrade notes

- Back up the database, runtime content and object storage first. Compared with v0.3.3, this release adds 14 SQL migrations for backend runs, governance, tasks and attachments. Review the [migration files](database/migrations) and apply pending migrations once in order before starting the new API. Verify runtime-role grants and follow the [upgrade procedure](docs/OPERATIONS.md#5-upgrades-and-capacity-changes).
- Keep app configuration, runtime content, databases, object storage and encryption keys outside disposable release directories. Do not initialize an existing deployment as a fresh install.
- Check SMTP settings for email registration and reset. To disable these self-service flows explicitly, set `AUTH_EMAIL_DISABLED=1`; existing password and SSO sign-in remain available.
- Check application permissions, quota settings, saved conversations and attachment access after upgrading. Before rolling back code, review in-flight runs and pending confirmations; do not drop audit or run records.

[Full comparison with v0.3.3](https://github.com/iflabx/agentifui/compare/v0.3.3...v0.4.0)

## [0.3.3] - 2026-11-13

### Fixed

- Honor `AUTH_PHONE_OTP_ENABLED` on login and registration pages: hide phone-login links when disabled and redirect direct phone-login visits to the normal login page.
- Use the existing server-side flag for both phone authentication and its UI; configuration changes require a Web service restart, not a new public build variable.

### Changed

- Remove unused Claude, Cursor, Spec Kit, VS Code and repository MCP configuration, along with the replaced Python locale validator and obsolete Claude lint command.
- Preserve reusable contributor guidelines and Dify implementation boundaries in the public documentation.

### Upgrade notes

- No database migration or dependency-version change is required. Phone authentication remains enabled by default for compatibility.
- Set `AUTH_PHONE_OTP_ENABLED=false` in private runtime configuration and restart the Web service to turn off phone login. Other login methods and existing data are unchanged.

## [0.3.2] - 2026-11-13

### Added

- Docker source-build installation with separate Web/API services and optional PostgreSQL 18, Redis and private S3-compatible storage services; no image-registry account is required.
- Manual Web/API replica sizing and expansion/contraction with dedicated gateway routing, a fixed content writer and graceful request/outbox draining.
- Explicit fresh-install database, content and storage initialization commands, separate from normal application startup and existing-installation upgrades.
- Docker installation and capacity-management runbooks, configuration templates and isolated container-startup smoke tooling.

### Changed

- Build optional MinIO server/client images from pinned upstream source, retaining upstream license and source identification.
- Include Docker image builds and real container startup checks in the required CI aggregate; reuse the image build instead of duplicating the Web build in the same run.
- Expand Docker build-context exclusions and keep private research/validation directories out of TypeScript inputs.
- Clarify host/PM2 upgrade backups, content preservation and reviewed incremental migration procedures; the existing host deployment path remains supported.

### Upgrade notes

- No database schema migration or dependency-version change is introduced relative to `v0.3.1`.
- Existing installations must preserve their database, objects, runtime content, credentials and deployment configuration. Do not replay fresh-install initialization on existing data.
- Docker is an alternative deployment method, not an automatic migration or production cutover. Manual scaling does not update application versions or replace data services.
- Public build settings are compiled into Web assets; build for the target environment rather than reusing a staging-configured image. Real credentials remain runtime-only.
- This release publishes source and deployment tooling; it does not publish prebuilt application images or claim production capacity/load-test results.

## [0.3.1] - 2026-11-12

This release aligns the application package version with `v0.3.1`. It includes the accumulated changes since `v0.2.0` (354 non-merge commits), summarized below by functional area.

### Added

- Better Auth GitHub OAuth using server-side `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`; GitHub login is explicitly opt-in with `NEXT_PUBLIC_GITHUB_LOGIN_ENABLED`.
- Email verification and password-reset email delivery with recipient-level rate limits.
- Public page content contracts, storage and APIs; admin content editing and translate-all support.
- Dify input moderation with localized feedback, recent workflow execution views, and improved thinking-content presentation.
- Trusted authenticated-user context for Dify proxy operations and safer file-preview handling.

### Changed

- Align Dify Service API behavior with Dify 1.19.
- Improve chat stream recovery, assistant-message persistence, history synchronization, generated titles, stop-state recovery and attachment previews.
- Preserve SSE connection lifetimes and improve aborted/long-running upstream request handling.
- Strengthen session identity and authentication boundaries across Better Auth, Next.js and Fastify while preserving strict account-linking rules.
- Refactor chat, workflow, API, data/cache, auth, storage and admin modules into smaller responsibility-focused units.
- Refresh configuration, deployment, security and contributor documentation.

### Fixed

- Prevent missing, duplicate or incomplete assistant replies in chat history, including interrupted and malformed thinking streams.
- Ensure persistence completes before history synchronization and retain normalized fallback output and stopped metadata.
- Bind signed upload grants to the declared MIME type and file size; improve private avatar and storage authorization behavior.
- Bound Dify response lifetimes and sanitize failure records.
- Harden Markdown rendering and update KaTeX consistently across math-rendering dependencies.
- Fix profile-name preservation, auth redirects, app selection, workflow input/file state and cache invalidation/lifecycle issues.

### Security

- Scope Dify file preview and proxy identity to the authenticated actor; avoid exposing injected identity fields in user forms.
- Tighten authentication, SSO, publication and test-data isolation boundaries.
- Keep GitHub OAuth credentials server-side and deployment-local; never put them in `NEXT_PUBLIC_*`, source control or container images.

### Operations

- Improve isolated build outputs, production deployment/smoke/rollback safeguards, bounded CI workers, pinned object-storage test tooling and publication checks.
- Require explicit isolated database configuration for integration tests and expand architecture, localization and content validation.
- Preserve separate deployment configuration and runtime data; this release does not change the existing PM2 production deployment method.

### Upgrade notes

- GitHub login is hidden unless explicitly enabled. Configure both server-side OAuth credentials and register `https://<your-domain>/api/auth/better/callback/github`; rebuild the Web application after changing the public flag.
- Configure and test the supported SMTP/email transport if using email verification or password reset.
- Review the deployment and database migration documentation when upgrading. No new database migration was required for this release candidate.

## [0.2.0] - 2025-12-12

### Security

- **CRITICAL**: Fixed CVE-2025-55182 - React Server Components Remote Code Execution vulnerability (Critical Severity, CVSS 10.0)
- **CRITICAL**: Fixed CVE-2025-55184 & CVE-2025-67779 - Denial of Service vulnerabilities (High Severity, CVSS 7.5)
- **CRITICAL**: Fixed CVE-2025-55183 - Source Code Exposure vulnerability (Medium Severity, CVSS 5.3)
- Upgraded React from 19.1.1 to 19.1.4
- Upgraded Next.js from 15.4.7 to 15.4.10

### Added

- Enhanced think block parsing for multiple and nested blocks (#305)
- Complete admin content image upload system (#288, #286, #283)
  - Image upload service and custom hook (#283)
  - Image upload dialog component (#286)
  - Editor integration (#288)
  - Auto-cleanup for unused content images (#289)
- Content-images storage bucket for admin editor (#278)
- Configurable email domain for SSO providers (#274)
- Comprehensive document preview system with i18n support (#194)
- Search functionality in application instances list (#192)
- English fallback for missing translation keys (#186)
- Version display in about menu (#201)
- Optimized CI workflows and i18n translation system (#204)
- MCP server configuration with environment variables (#202)
- Enhanced Claude AI agent reviewer capabilities

### Fixed

- Dify retriever resource extraction from metadata (#287)
- Image upload race condition and premature cleanup (#291)
- Image alignment property in content editor (#282)
- Image width/height input handling in context menu (#277)
- UUID generation function migration from uuid_generate_v4() to gen_random_uuid() (#271)
- Invalid Beijing timezone and validation feedback (#260)
- Confirm dialog blocking background modal interactions (#259)
- Start Exploring button navigation URL in all languages (#246)
- Provider management modal UI and functionality (#217)
- Hardcoded text replacement with i18n in file preview (#207)
- Color mapping in sidebar and chat-input components (#233)
- Sidebar highlight mutex behavior consistency (#198)
- Sidebar highlight delay when switching conversations (#190)
- CI PR creation authentication issues (#206)
- Lint issues with safe unused variable and import removal (#200)

### Changed

- **Major**: Migrated entire codebase from isDark conditional logic to Tailwind dark: prefix
  - 250+ conversions across 20+ pull requests
  - Improved code consistency and maintainability
  - Better Tailwind CSS best practices adoption
- Rebuilt content editor with drag-and-drop component system (#209)
- Centralized auth error handling with enhanced security validation (#280)
- Aligned Claude agents with AgentifUI project requirements (#191)
- Eliminated explicit any types in Dify services (#211)
- Improved desktop user avatar component with Tailwind best practices (#216)

### Removed

- Deprecated stagewise toolbar integration (#189)
- Docker deployment section from documentation (#188)
- Unused files and cleaned up PM2 scripts (#183)

### Chores

- Updated Jest to latest version (#306)
- Added Speckit framework configuration (#294)
- Locked pnpm version to 10.14.0 (#212)
- Updated favicon (#219)
- Added ccusage statusline in Claude Code (#210)
- Moved .claude/settings.json to example file (#270)
- Restructured and cleaned up documentation (#187)
- Auto-updated translations (#297, #285, #242, #218, #208)

## [0.1.0] - 2025-07-31

### Added

#### Core Platform Features

- **Enterprise-Grade Chat Interface**: Responsive chat UI supporting desktop and mobile devices
- **Multi-Application Support**: Support for chatbot, workflow, text-generation, and agent application types
- **Real-time Message Streaming**: Dify API integration with streaming responses and auto-scroll
- **Conversation Management**: Message persistence with resume-from-breakpoint capability
- **Message Actions**: Copy, edit, regenerate, and feedback functionality for chat messages

#### Authentication & Security

- **Supabase Authentication**: Complete user authentication system with SSO support
- **Row-Level Security (RLS)**: Database-level security policies for data isolation
- **Encrypted API Key Storage**: Secure storage and management of API keys with encryption
- **Role-Based Access Control**: Admin and user role management with permission controls
- **Multi-Provider SSO**: Support for various SSO providers including SAML and OAuth

#### User Management & Organizations

- **User Profile Management**: Comprehensive user profile system with avatar support
- **Group Management**: Department/group-based user organization and permissions
- **Admin Dashboard**: Complete administrative interface for user and system management
- **User Permissions**: Granular permission control for applications and features

#### Internationalization & Accessibility

- **Multi-Language Support**: Full i18n support for 10 languages (zh-CN, en-US, es-ES, zh-TW, ja-JP, de-DE, fr-FR, it-IT, pt-PT, ru-RU)
- **Theme System**: Light/dark theme support with system preference detection
- **Accessibility Features**: WCAG-compliant components with keyboard navigation and screen readers
- **Responsive Design**: Mobile-first responsive design with touch-friendly interfaces

#### Technical Infrastructure

- **Next.js 15 App Router**: Modern React 19 application with App Router architecture
- **TypeScript Coverage**: Full TypeScript implementation with strict type checking
- **Supabase Integration**: Complete backend-as-a-service integration (Auth + DB + Storage)
- **State Management**: Zustand-based state management with persistence
- **Real-time Updates**: Supabase real-time subscriptions for live data synchronization

#### Development & Quality Tools

- **Code Quality**: ESLint, Prettier, and TypeScript configurations
- **Testing Framework**: Jest testing setup with coverage reporting
- **Git Hooks**: Husky and lint-staged for automated code quality checks
- **I18n Validation**: Custom scripts for translation consistency checking
- **Build Optimization**: Production-ready build configurations with bundle analysis

#### API & Integration Features

- **Dify API Integration**: Complete integration with Dify services for LLM capabilities
- **RESTful API**: Well-designed API endpoints for frontend-backend communication
- **File Upload Support**: File attachment and preview capabilities
- **Caching System**: Intelligent caching for improved performance
- **Error Handling**: Comprehensive error handling with user-friendly messages

### Technical Details

#### Architecture

- **3-Tier Architecture**: Clean separation of presentation, business logic, and data layers
- **Service Layer Pattern**: Organized service classes for API integrations and business logic
- **Custom Hooks**: Reusable React hooks for state management and side effects
- **Component Library**: Modular UI components built with Radix UI primitives

#### Database Design

- **PostgreSQL**: Robust relational database with advanced features
- **Migration System**: Version-controlled database schema migrations
- **Performance Optimization**: Proper indexing and query optimization
- **Data Integrity**: Foreign key constraints and validation rules

#### Security Features

- **API Key Encryption**: Industry-standard encryption for sensitive data storage
- **CORS Configuration**: Proper cross-origin resource sharing setup
- **Input Validation**: Comprehensive input validation and sanitization
- **Authentication Flows**: Secure authentication with JWT token management

### Performance & Optimization

- **Bundle Optimization**: Code splitting and lazy loading implementation
- **Image Optimization**: Next.js Image component with optimization
- **Caching Strategy**: Multi-level caching for improved performance
- **Memory Management**: Efficient state management and memory usage

### Developer Experience

- **Development Tools**: Comprehensive development toolchain setup
- **Documentation**: Detailed documentation for setup, deployment, and architecture
- **Code Standards**: Consistent code style and quality standards
- **CI/CD Ready**: Prepared for continuous integration and deployment

[0.2.0]: https://github.com/iflabx/agentifui/releases/tag/v0.2.0
[0.1.0]: https://github.com/iflabx/agentifui/releases/tag/v0.1.0
