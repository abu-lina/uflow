# 🚀 GitHub Actions Workflows

This repository uses a **best-practice workflow architecture** designed for optimal CI/CD performance and quality assurance.

## 📋 Workflow Overview

### **1. Main CI Pipeline** (`ci.yml`)

**Purpose**: Fast, essential checks that run on every push/PR
**Trigger**: Push to any branch, PR to main/develop
**Frequency**: Every code change

**What it does**:

- ✅ **Quality Checks** (8 min): ESLint, TypeScript, dependency check
- ✅ **Tests** (12 min): Unit tests with coverage
- ✅ **Build & Test** (15 min): Build app, test critical endpoints
- ✅ **Security Basic** (8 min): npm audit for moderate+ vulnerabilities
- ✅ **Status Report**: Comprehensive summary of all checks

**Total CI Time**: ~43 minutes (parallel execution)

## Required checks

The active ruleset "CI gates for main" blocks a merge to `main` until these checks pass. They are the only two jobs in `ci.yml` (#1252):

- `Run Tests`: IOC scan, unit tests with coverage (Codecov), memory-backend tests, shell lint, i18n
- `Playwright smoke suite`: IOC scan, ESLint (warning cap), type check, formatting, hook tests, DB tests, the production build with PWA output checks and performance budgets, Playwright smoke suite

There is no `CI Summary` job and no CI run on push to `main`. Each job runs the Supply Chain IOC scan as its first step after checkout. Neither job has `needs`, `if:` or `continue-on-error`, and the `pull_request` trigger has no branch or path filter, because a skipped required check counts as passing. Don't rename or add a job without updating the ruleset: it matches on the exact check name (`src/__tests__/safety/ci-required-checks.test.ts`).

## 🎯 Best Practices Implemented

### **Fast Feedback Loop**

- **Essential checks run first** (quality, tests)
- **Parallel job execution** where possible
- **Optimized timeouts** for each job type
- **Early failure detection** prevents wasted resources

### **Resource Optimization**

- **No duplicate builds** between workflows
- **Efficient caching** with npm cache
- **Smart job dependencies** prevent unnecessary runs
- **Artifact retention** for 30 days

## 🚦 Workflow Triggers

### **Main CI Pipeline**

```yaml
on:
  push:
    branches: [main, develop, 'feat/*', 'fix/*']
  pull_request:
    branches: [main, develop]
  workflow_dispatch: # Manual trigger
```

## 🔧 Required Secrets

### **Essential (for CI)**

```bash
NEXT_PUBLIC_SUPABASE_URL=your_supabase_url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
```

### **Optional (for enhanced security)**

```bash
CODECOV_TOKEN=your_codecov_token
SNYK_TOKEN=your_snyk_token
```

#### **Setting up Snyk Token**

1. Sign up at [snyk.io](https://snyk.io)
2. Go to Account Settings → API Token
3. Generate a new token
4. Add it as `SNYK_TOKEN` in GitHub repository secrets
5. **Note**: Without this token, Snyk scans will be skipped (workflow continues)

## 📊 Monitoring & Reports

### **CI Pipeline Reports**

- **GitHub Step Summary**: Real-time status updates
- **Artifacts**: Bundle analysis, test coverage
- **Job Dependencies**: Clear success/failure chain

## 🚨 Troubleshooting

### **Common Issues**

#### **Build Failures**

```bash
# Check environment variables
echo $NEXT_PUBLIC_SUPABASE_URL
echo $NEXT_PUBLIC_SUPABASE_ANON_KEY

# Verify build locally
npm run build
```

#### **Test Failures**

```bash
# Run tests locally
npm run test

# Check test coverage
npm run test:coverage
```

#### **Linting Issues**

```bash
# Fix auto-fixable issues
npm run lint:fix

# Check specific files
npx eslint src/components/MyComponent.tsx
```

### **Workflow Debugging**

1. **Check job dependencies** in workflow files
2. **Verify secret values** are set correctly
3. **Review timeout settings** for long-running jobs
4. **Check artifact uploads** for reports

## 🔄 Manual Execution

### **Run Main CI**

```bash
gh workflow run "Main CI Pipeline"
```

### **Re-run Failed Jobs**

- Use GitHub UI to re-run specific failed jobs
- Avoid re-running entire workflows unless necessary

## 📈 Performance Metrics

### **Target Times**

- **Quality Checks**: < 8 minutes
- **Tests**: < 12 minutes
- **Build & Test**: < 15 minutes
- **Security Basic**: < 8 minutes
- **Total CI**: < 45 minutes

## 🎉 Success Indicators

### **CI Pipeline Success**

- ✅ All quality checks pass
- ✅ Tests pass with coverage
- ✅ Build succeeds
- ✅ Critical endpoints accessible
- ✅ No security vulnerabilities

## 🔮 Future Enhancements

### **Potential Additions**

- **Visual regression testing** with Playwright
- **Bundle size monitoring** with size-limit
- **Performance budgets** enforcement
- **Automated dependency updates** with Dependabot
- **Deployment automation** to staging/production

### **Optimization Opportunities**

- **Parallel job execution** improvements
- **Caching strategy** enhancements
- **Test parallelization** for faster feedback
- **Conditional job execution** based on changes

---

**💡 Pro Tip**: Use the GitHub Actions UI to monitor workflow performance and identify bottlenecks.
