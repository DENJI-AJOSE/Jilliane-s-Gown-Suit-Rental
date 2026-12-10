# GitHub Pages deployment

The repository keeps the original JPG gown photos, but the website deployment packages only the files it serves, including the matching WebP images. This keeps the Pages upload below GitHub's 1 GB limit without removing the JPG backups from the repository.

## One-time GitHub setting

After pushing `.github/workflows/deploy-pages.yml`, open the repository on GitHub and:

1. Go to **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to **GitHub Actions**.
3. Push the updated website files to the `main` branch, or run **Deploy static website to GitHub Pages** from **Actions → Workflows**.

The workflow uploads the site files and WebP images, but leaves the large JPG copies and unrelated source files out of the Pages artifact. It retains the custom-domain `CNAME` file. The image popup also uses the WebP copy, so it does not need the JPG asset.

If a Pages deployment fails, open the failed `Deploy website` job and check its annotations. The build step reports the staged site size with `du -sh _site`.
