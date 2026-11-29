# Approved desktop auth refinement

Reference screenshots for the approved 1100 px desktop container and 430 px form. The desktop, wide, and compact captures show the approved prototype at 1200 × 800, 1440 × 900, and 960 × 720. Mobile captures document the unchanged Android composition at 390 × 844. All screenshots use the Autumn Reader palette and logo.

`implementation-login-light-desktop.png` and `implementation-login-dark-desktop.png` match their approved prototype screenshots pixel for pixel at 1200 × 800. Both Android implementation screenshots match the pre-refinement implementation screenshots in the parent directory pixel for pixel at 390 × 844.

`native-login-light-en.png` is a crop of the CachyOS Tauri window captured with Spectacle after `npm run tauri dev`. `approved-login-light-en.png` is the matching English prototype at 1200 × 800. The crop aligns the two 1100 px containers. Their mean absolute RGB difference is 2.527; 97.41% of pixels differ by no more than 8 per channel. The remaining differences are concentrated around text rendering and the viewport edge.
