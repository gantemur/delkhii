import { freezeTree } from './validation.js';

export const SOURCES = freezeTree([
  {
    "id": "ne-110m-land",
    "role": "canonical-land",
    "sourceEdition": "4.0.0",
    "archive": {
      "byteLength": 69700,
      "name": "ne_110m_land.zip",
      "sha256": "1926c621afd6ac67c3f36639bb1236134a48d82226dc675d3e3df53d02d2a3de"
    },
    "archiveMetadata": {
      "readmeVersion": "4.0.0",
      "versionFile": "4.1.0",
      "websiteVersion": "4.0.0"
    },
    "inputRecords": 127,
    "members": [
      [
        "ne_110m_land.README.html",
        21649,
        "631fd1579d3da3e480c1082695508784ae295bf53b8e1248455b22bb6b6d24d2"
      ],
      [
        "ne_110m_land.VERSION.txt",
        7,
        "0874a8fe36effb87780f431845b5a7d85be657f2bd998ce8eeace717860d3b78"
      ],
      [
        "ne_110m_land.cpg",
        5,
        "3ad3031f5503a4404af825262ee8232cc04d4ea6683d42c5dd0a2f2a27ac9824"
      ],
      [
        "ne_110m_land.dbf",
        3431,
        "db7cf6d2de2811df09bd7fcc6f243ab78a715b83571a0cb7b36b4e2af3297caa"
      ],
      [
        "ne_110m_land.prj",
        147,
        "3259f0e55290a82b1350646f604e8a7ee1e2136c0320a40fad838ab40819fff8"
      ],
      [
        "ne_110m_land.shp",
        89504,
        "8689e6932b8e370e2ca4587cf3ba21e460b1235db37b6ed3c172c35b4a6088de"
      ],
      [
        "ne_110m_land.shx",
        1116,
        "2719254764a70262a34333581d582d503b8af5d6626e6da4eb2b5f86e7316faa"
      ]
    ]
  },
  {
    "id": "ne-110m-coastline-reference",
    "role": "comparison-coastline",
    "sourceEdition": "4.1.0",
    "archive": {
      "byteLength": 85352,
      "name": "ne_110m_coastline.zip",
      "sha256": "664449b39070027e882abb295974d182afec18ca21107273d17e9e8bf6f64817"
    },
    "archiveMetadata": {
      "readmeVersion": "4.1.0",
      "versionFile": "4.1.0",
      "websiteVersion": "4.1.0"
    },
    "inputRecords": 134,
    "members": [
      [
        "ne_110m_coastline.README.html",
        22376,
        "8c372267294c971f327b14d8c01016883cf05ddb8cc21c92a625b28ceaa2c3b7"
      ],
      [
        "ne_110m_coastline.VERSION.txt",
        7,
        "0874a8fe36effb87780f431845b5a7d85be657f2bd998ce8eeace717860d3b78"
      ],
      [
        "ne_110m_coastline.cpg",
        5,
        "3ad3031f5503a4404af825262ee8232cc04d4ea6683d42c5dd0a2f2a27ac9824"
      ],
      [
        "ne_110m_coastline.dbf",
        3747,
        "ac7e59083a862bafc20b86d73595fdf2a7c0693a411cf3ba91910a5de9df9bc3"
      ],
      [
        "ne_110m_coastline.prj",
        147,
        "3259f0e55290a82b1350646f604e8a7ee1e2136c0320a40fad838ab40819fff8"
      ],
      [
        "ne_110m_coastline.shp",
        89652,
        "a1f8285d0e0a4858392cd78fc74fa3ee4cd9088947cf6e3693729dc852d70b60"
      ],
      [
        "ne_110m_coastline.shx",
        1172,
        "53d8c141edfb7e05c59feecc7bb64b0e22bc2e282dfa1024d20ae54c3ef7b01e"
      ]
    ]
  }
]);
