# Дэлхий · Delkhii

Туршилтын хувилбар. Бөмбөрцгийг чирж эргүүлнэ. Хулганын дугуй эсвэл хоёр хуруугаар томруулж, дарж цэг сонгоно. Хэмжилт, навигацид зориулаагүй.

**Experimental development preview.** Explore the orthographic globe, equirectangular map, or equal-area Mollweide map in Mongolian or English. Switch to EN in the header. Drag to rotate, scroll or pinch to zoom and click or tap to select a point. After focusing the globe, use the arrow keys to turn it, + and − to zoom, Enter to select the centre and Home to reset.

While you move, the globe shows a coarse preview. Pause to see the detailed fill and land outline. A partial outline message means some edge intervals could not be resolved. Grey indicates unknown coverage. The optional scalar field and example curves are mathematical illustrations.

On either map, **Pan** moves the visible crop and **Recenter** turns the projection, including latitude. Scroll or pinch to zoom around the pointer or midpoint. Each projection restores its own view when you switch. The selected point and its field value stay in geographic coordinates. The grid and poles are Earth-fixed. A partial-lines message indicates unresolved segments in the settled view.

## Run locally

From this directory with Python 3, run

```sh
python3 -m http.server 4179 --bind 127.0.0.1
```

Open [the local globe](http://127.0.0.1:4179/). Stop with Ctrl+C. Use a current browser with JavaScript modules, module workers, BigInt and Web Crypto. The site uses relative paths and requires HTTPS or a loopback server. It has no build step or external runtime dependencies.

## Geography and mathematics

Made with Natural Earth. Gazar prepared the 1:110m land geometry and matching outline. The land payload is 4.0.0, although the archive version file says 4.1.0. The separate 4.1.0 comparison coastline is excluded. Geodetic latitudes are displayed on a unit sphere. Inland waters are selective and one tiny touching hole was filled. The globe is unsuitable for navigation or surveying. Select the map credit for details, or read the [notice](data/NOTICE.txt), [manifest](data/manifest.json), [land correspondence](data/provenance.json) and [Natural Earth terms](https://www.naturalearthdata.com/about/terms-of-use/).

Delkhii evaluates land membership on chart-linear edges. Bumbug 0.2.0 provides sphere geometry, frames, rotation, projection, clipping, chart tracing and orthographic sampling. The two maps use Bumbug 0.3.1. The core geometry derives from [Odod](https://github.com/gantemur/odod/tree/98f7f2221edf71bdf9b93f6f4ac543f690f39d89). The data terms apply to the geographic material. This preview grants no additional software license.

## Feedback

Please use [Delkhii issues](https://github.com/gantemur/delkhii/issues) to describe what happened and what you expected. Include your browser, device, language, layer choices and steps to reproduce. Reports from physical phones and Safari are especially useful. Remove sensitive details from screenshots.

## Гадаргын өндөр · Elevation

Гадаргын өндрийг сонгоход өгөгдөл ачаална. Метрээр өгсөн сөрөг утга хуурай газарт ч тохиолдоно.

Choose Elevation to load [Gazar’s 0.25° reduction](data/relief/0.1.0/NOTICE.txt) of NOAA ETOPO 2022 ice-surface relief and bathymetry (CC0 1.0). The selected value is the encoded mean for one cell in metres relative to EGM2008. At an exact pole it is the mean of the adjoining row. The full value is in the source dialog and readout tooltip. A negative value can occur on land. The fixed scale runs from −10,000 to +7,000 m. Display colours use the arithmetic mean of known screen samples. Fine features are smoothed and model accuracy varies. The outline is independent. See the [data manifest](data/relief/0.1.0/manifest.json) for provenance and limits.
