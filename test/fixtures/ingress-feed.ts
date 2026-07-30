/**
 * Real `app.bsky.feed.getAuthorFeed` responses from @ingress.com, captured from the
 * public AppView. One item per distinct embed type seen across 168 posts, plus the
 * newest few — so every branch of `normalize()` is exercised by real data rather
 * than by shapes invented to match the code.
 *
 * A .ts module rather than a .json file so it compiles into dist/ alongside the
 * tests, with no import-attribute or asset-copying step.
 */
import type { AppBskyFeedDefs } from '@atproto/api';

const fixture = {
  "capturedFrom": "https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=ingress.com&filter=posts_and_author_threads",
  "note": "Real AppView responses, trimmed to one item per distinct embed type plus the newest 5.",
  "items": [
    {
      "post": {
        "uri": "at://did:plc:agnrn37egagk4zpcl2p6tqp5/app.bsky.feed.post/3mrsj2ww4pc2m",
        "cid": "bafyreihaazfuo7b26hw5lzrcz7bjmg63hwracntfdntmsbcjql5p6g5mhm",
        "author": {
          "did": "did:plc:agnrn37egagk4zpcl2p6tqp5",
          "handle": "ingress.com",
          "displayName": "Ingress",
          "avatar": "https://cdn.bsky.app/img/avatar/plain/did:plc:agnrn37egagk4zpcl2p6tqp5/bafkreic57jpxpxiswsiyg7j72m2j57l52cagkuridabak457rzxnijkaju",
          "associated": {
            "chat": {
              "allowIncoming": "all"
            },
            "activitySubscription": {
              "allowSubscriptions": "followers"
            }
          },
          "labels": [],
          "createdAt": "2025-07-10T00:26:35.633Z"
        },
        "record": {
          "$type": "app.bsky.feed.post",
          "createdAt": "2026-07-29T18:02:22.008Z",
          "embed": {
            "$type": "app.bsky.embed.images",
            "images": [
              {
                "alt": "Hank Johnson shared a protip on using a Heatsink Portal Mod",
                "aspectRatio": {
                  "height": 405,
                  "width": 540
                },
                "image": {
                  "$type": "blob",
                  "ref": {
                    "$link": "bafkreig5jhwc4ett3ogfsekuizltqyprg3iqrwon4ojs77r2tm6ro3if6e"
                  },
                  "mimeType": "image/jpeg",
                  "size": 144455
                }
              }
            ]
          },
          "langs": [
            "en"
          ],
          "text": "We recently updated New Agent Training so new recruits can learn the basics directly from Devra or Hank. We are adding new contextual modals or Agent Protips that extend their helpful hints beyond the tutorial. These are meant to help all Agents, but veterans can disable them in the Settings menu."
        },
        "embed": {
          "images": [
            {
              "thumb": "https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:agnrn37egagk4zpcl2p6tqp5/bafkreig5jhwc4ett3ogfsekuizltqyprg3iqrwon4ojs77r2tm6ro3if6e",
              "fullsize": "https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:agnrn37egagk4zpcl2p6tqp5/bafkreig5jhwc4ett3ogfsekuizltqyprg3iqrwon4ojs77r2tm6ro3if6e",
              "alt": "Hank Johnson shared a protip on using a Heatsink Portal Mod",
              "aspectRatio": {
                "height": 405,
                "width": 540
              }
            }
          ],
          "$type": "app.bsky.embed.images#view"
        },
        "bookmarkCount": 1,
        "replyCount": 0,
        "repostCount": 3,
        "likeCount": 15,
        "quoteCount": 1,
        "indexedAt": "2026-07-29T18:02:23.873Z",
        "labels": []
      }
    },
    {
      "post": {
        "uri": "at://did:plc:agnrn37egagk4zpcl2p6tqp5/app.bsky.feed.post/3mnxcpai4422w",
        "cid": "bafyreia3guv3hsqql2jiptd7cyxrpnn35wewvk5sla5vtt6yd7pshjvszi",
        "author": {
          "did": "did:plc:agnrn37egagk4zpcl2p6tqp5",
          "handle": "ingress.com",
          "displayName": "Ingress",
          "avatar": "https://cdn.bsky.app/img/avatar/plain/did:plc:agnrn37egagk4zpcl2p6tqp5/bafkreic57jpxpxiswsiyg7j72m2j57l52cagkuridabak457rzxnijkaju",
          "associated": {
            "chat": {
              "allowIncoming": "all"
            },
            "activitySubscription": {
              "allowSubscriptions": "followers"
            }
          },
          "labels": [],
          "createdAt": "2025-07-10T00:26:35.633Z"
        },
        "record": {
          "$type": "app.bsky.feed.post",
          "createdAt": "2026-06-10T18:10:59.113Z",
          "langs": [
            "en"
          ],
          "reply": {
            "parent": {
              "cid": "bafyreigwtp5czuhuxjoxjpugeqbh546sqdaur4himus2pc4kftmdvaw7jq",
              "uri": "at://did:plc:agnrn37egagk4zpcl2p6tqp5/app.bsky.feed.post/3mnxcoiimjs2w"
            },
            "root": {
              "cid": "bafyreigwtp5czuhuxjoxjpugeqbh546sqdaur4himus2pc4kftmdvaw7jq",
              "uri": "at://did:plc:agnrn37egagk4zpcl2p6tqp5/app.bsky.feed.post/3mnxcoiimjs2w"
            }
          },
          "text": "Additionally, we plan to grant 6 Apex to verified First Saturday participants in the APAC region whose events were affected by the 3-hour delay in 2X AP on Sat Jun 6. Thank you for your patience as we worked to resolve these issues."
        },
        "bookmarkCount": 0,
        "replyCount": 0,
        "repostCount": 1,
        "likeCount": 7,
        "quoteCount": 0,
        "indexedAt": "2026-06-10T18:10:59.468Z",
        "labels": []
      },
      "reply": {
        "root": {
          "uri": "at://did:plc:agnrn37egagk4zpcl2p6tqp5/app.bsky.feed.post/3mnxcoiimjs2w",
          "cid": "bafyreigwtp5czuhuxjoxjpugeqbh546sqdaur4himus2pc4kftmdvaw7jq",
          "author": {
            "did": "did:plc:agnrn37egagk4zpcl2p6tqp5",
            "handle": "ingress.com",
            "displayName": "Ingress",
            "avatar": "https://cdn.bsky.app/img/avatar/plain/did:plc:agnrn37egagk4zpcl2p6tqp5/bafkreic57jpxpxiswsiyg7j72m2j57l52cagkuridabak457rzxnijkaju",
            "associated": {
              "chat": {
                "allowIncoming": "all"
              },
              "activitySubscription": {
                "allowSubscriptions": "followers"
              }
            },
            "labels": [],
            "createdAt": "2025-07-10T00:26:35.633Z"
          },
          "record": {
            "$type": "app.bsky.feed.post",
            "createdAt": "2026-06-10T18:10:33.963Z",
            "langs": [
              "en"
            ],
            "text": "We extended Nemesis Redux: Umbra and Nemesis Redux: Courier premium campaign end times to Mon Jun 15 18:00 UTC. Agents who previously purchased these campaigns but did not fully complete them should see them in the Ingress Scanner app now (you may need to restart the app)."
          },
          "bookmarkCount": 0,
          "replyCount": 2,
          "repostCount": 3,
          "likeCount": 9,
          "quoteCount": 0,
          "indexedAt": "2026-06-10T18:10:34.271Z",
          "labels": [],
          "$type": "app.bsky.feed.defs#postView"
        },
        "parent": {
          "uri": "at://did:plc:agnrn37egagk4zpcl2p6tqp5/app.bsky.feed.post/3mnxcoiimjs2w",
          "cid": "bafyreigwtp5czuhuxjoxjpugeqbh546sqdaur4himus2pc4kftmdvaw7jq",
          "author": {
            "did": "did:plc:agnrn37egagk4zpcl2p6tqp5",
            "handle": "ingress.com",
            "displayName": "Ingress",
            "avatar": "https://cdn.bsky.app/img/avatar/plain/did:plc:agnrn37egagk4zpcl2p6tqp5/bafkreic57jpxpxiswsiyg7j72m2j57l52cagkuridabak457rzxnijkaju",
            "associated": {
              "chat": {
                "allowIncoming": "all"
              },
              "activitySubscription": {
                "allowSubscriptions": "followers"
              }
            },
            "labels": [],
            "createdAt": "2025-07-10T00:26:35.633Z"
          },
          "record": {
            "$type": "app.bsky.feed.post",
            "createdAt": "2026-06-10T18:10:33.963Z",
            "langs": [
              "en"
            ],
            "text": "We extended Nemesis Redux: Umbra and Nemesis Redux: Courier premium campaign end times to Mon Jun 15 18:00 UTC. Agents who previously purchased these campaigns but did not fully complete them should see them in the Ingress Scanner app now (you may need to restart the app)."
          },
          "bookmarkCount": 0,
          "replyCount": 2,
          "repostCount": 3,
          "likeCount": 9,
          "quoteCount": 0,
          "indexedAt": "2026-06-10T18:10:34.271Z",
          "labels": [],
          "$type": "app.bsky.feed.defs#postView"
        }
      }
    },
    {
      "post": {
        "uri": "at://did:plc:agnrn37egagk4zpcl2p6tqp5/app.bsky.feed.post/3mmgewrekfk2v",
        "cid": "bafyreibb36jdok24fjmikt7fswmyq4buwaw6vhoqqtfk5cg7mvlfqwjxem",
        "author": {
          "did": "did:plc:agnrn37egagk4zpcl2p6tqp5",
          "handle": "ingress.com",
          "displayName": "Ingress",
          "avatar": "https://cdn.bsky.app/img/avatar/plain/did:plc:agnrn37egagk4zpcl2p6tqp5/bafkreic57jpxpxiswsiyg7j72m2j57l52cagkuridabak457rzxnijkaju",
          "associated": {
            "chat": {
              "allowIncoming": "all"
            },
            "activitySubscription": {
              "allowSubscriptions": "followers"
            }
          },
          "labels": [],
          "createdAt": "2025-07-10T00:26:35.633Z"
        },
        "record": {
          "$type": "app.bsky.feed.post",
          "createdAt": "2026-05-22T07:10:32.005Z",
          "embed": {
            "$type": "app.bsky.embed.external",
            "external": {
              "description": "A technical debrief on server latency issues on Sat May 16.",
              "thumb": {
                "$type": "blob",
                "ref": {
                  "$link": "bafkreif5nu62gofllm4trxcoyvn5b3ksq7ut5nivvhneqqm7nrtnd3bfc4"
                },
                "mimeType": "image/jpeg",
                "size": 862856
              },
              "title": "May 16 Server Latency Debrief — Ingress",
              "uri": "https://ingress.com/en/news/2026-nia-debrief"
            }
          },
          "facets": [
            {
              "features": [
                {
                  "$type": "app.bsky.richtext.facet#link",
                  "uri": "https://ingress.com/en/news/2026-nia-debrief"
                }
              ],
              "index": {
                "byteEnd": 172,
                "byteStart": 145
              }
            }
          ],
          "langs": [
            "en"
          ],
          "text": "We hope this sheds more light on what happened during the May 16 Orion Anomalies, and what our team is doing to address it as quickly as we can. ingress.com/en/news/2026..."
        },
        "embed": {
          "external": {
            "uri": "https://ingress.com/en/news/2026-nia-debrief",
            "title": "May 16 Server Latency Debrief — Ingress",
            "description": "A technical debrief on server latency issues on Sat May 16.",
            "thumb": "https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:agnrn37egagk4zpcl2p6tqp5/bafkreif5nu62gofllm4trxcoyvn5b3ksq7ut5nivvhneqqm7nrtnd3bfc4"
          },
          "$type": "app.bsky.embed.external#view"
        },
        "bookmarkCount": 0,
        "replyCount": 3,
        "repostCount": 8,
        "likeCount": 33,
        "quoteCount": 3,
        "indexedAt": "2026-05-22T07:10:33.362Z",
        "labels": []
      }
    },
    {
      "post": {
        "uri": "at://did:plc:agnrn37egagk4zpcl2p6tqp5/app.bsky.feed.post/3mlvovzdvqc2b",
        "cid": "bafyreihiw2ipj6zc4dolprz6vj7tm4l5ep5vqoazr4ieuzpbuzjfgq4olm",
        "author": {
          "did": "did:plc:agnrn37egagk4zpcl2p6tqp5",
          "handle": "ingress.com",
          "displayName": "Ingress",
          "avatar": "https://cdn.bsky.app/img/avatar/plain/did:plc:agnrn37egagk4zpcl2p6tqp5/bafkreic57jpxpxiswsiyg7j72m2j57l52cagkuridabak457rzxnijkaju",
          "associated": {
            "chat": {
              "allowIncoming": "all"
            },
            "activitySubscription": {
              "allowSubscriptions": "followers"
            }
          },
          "labels": [],
          "createdAt": "2025-07-10T00:26:35.633Z"
        },
        "record": {
          "$type": "app.bsky.feed.post",
          "createdAt": "2026-05-15T15:53:48.684Z",
          "embed": {
            "$type": "app.bsky.embed.record",
            "record": {
              "cid": "bafyreigrp5o2r4byu4xutcbo6lqwyq2j2c2ph3337d37d3ipoo77mpqv3i",
              "uri": "at://did:plc:lk7tj2fpiib4ewrt53jktvoe/app.bsky.feed.post/3mluinudzcc25"
            }
          },
          "facets": [
            {
              "features": [
                {
                  "$type": "app.bsky.richtext.facet#tag",
                  "tag": "IngressOrion"
                }
              ],
              "index": {
                "byteEnd": 13,
                "byteStart": 0
              }
            },
            {
              "$type": "app.bsky.richtext.facet",
              "features": [
                {
                  "$type": "app.bsky.richtext.facet#mention",
                  "did": "did:plc:lk7tj2fpiib4ewrt53jktvoe"
                }
              ],
              "index": {
                "byteEnd": 85,
                "byteStart": 63
              }
            }
          ],
          "langs": [
            "en"
          ],
          "text": "#IngressOrion Sydney and Prague. Sat May 16. Eggs-citing times @ryantluke.bsky.social"
        },
        "embed": {
          "record": {
            "uri": "at://did:plc:lk7tj2fpiib4ewrt53jktvoe/app.bsky.feed.post/3mluinudzcc25",
            "cid": "bafyreigrp5o2r4byu4xutcbo6lqwyq2j2c2ph3337d37d3ipoo77mpqv3i",
            "author": {
              "did": "did:plc:lk7tj2fpiib4ewrt53jktvoe",
              "handle": "ryantluke.bsky.social",
              "displayName": "Ryant",
              "avatar": "https://cdn.bsky.app/img/avatar/plain/did:plc:lk7tj2fpiib4ewrt53jktvoe/bafkreiazi64xlq25krez2ioencl33nomgxkjrfqatoq2t3duvhcbj4qyi4",
              "associated": {
                "activitySubscription": {
                  "allowSubscriptions": "followers"
                }
              },
              "labels": [],
              "createdAt": "2024-11-15T02:07:35.160Z"
            },
            "value": {
              "$type": "app.bsky.feed.post",
              "createdAt": "2026-05-15T04:29:12.820Z",
              "embed": {
                "$type": "app.bsky.embed.images",
                "images": [
                  {
                    "alt": "",
                    "aspectRatio": {
                      "height": 2250,
                      "width": 4000
                    },
                    "image": {
                      "$type": "blob",
                      "ref": {
                        "$link": "bafkreiflckfekrnbd3k32v3olbxia6ekgdhofwofuxuubomkufii5oreky"
                      },
                      "mimeType": "image/jpeg",
                      "size": 1957336
                    }
                  },
                  {
                    "alt": "",
                    "aspectRatio": {
                      "height": 4000,
                      "width": 2250
                    },
                    "image": {
                      "$type": "blob",
                      "ref": {
                        "$link": "bafkreiaxqgnxofbjbwpfentes6lm3trv5o74lfymopqbcxrwnvgz6z5cca"
                      },
                      "mimeType": "image/jpeg",
                      "size": 1654486
                    }
                  }
                ]
              },
              "facets": [
                {
                  "features": [
                    {
                      "$type": "app.bsky.richtext.facet#tag",
                      "tag": "ingress"
                    }
                  ],
                  "index": {
                    "byteEnd": 59,
                    "byteStart": 51
                  }
                }
              ],
              "langs": [
                "en"
              ],
              "text": "In Sydney let the prepping for the Anomaly begin!\n\n#ingress"
            },
            "labels": [],
            "likeCount": 1,
            "replyCount": 0,
            "repostCount": 0,
            "quoteCount": 1,
            "indexedAt": "2026-05-15T04:29:26.167Z",
            "embeds": [
              {
                "images": [
                  {
                    "thumb": "https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:lk7tj2fpiib4ewrt53jktvoe/bafkreiflckfekrnbd3k32v3olbxia6ekgdhofwofuxuubomkufii5oreky",
                    "fullsize": "https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:lk7tj2fpiib4ewrt53jktvoe/bafkreiflckfekrnbd3k32v3olbxia6ekgdhofwofuxuubomkufii5oreky",
                    "alt": "",
                    "aspectRatio": {
                      "height": 2250,
                      "width": 4000
                    }
                  },
                  {
                    "thumb": "https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:lk7tj2fpiib4ewrt53jktvoe/bafkreiaxqgnxofbjbwpfentes6lm3trv5o74lfymopqbcxrwnvgz6z5cca",
                    "fullsize": "https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:lk7tj2fpiib4ewrt53jktvoe/bafkreiaxqgnxofbjbwpfentes6lm3trv5o74lfymopqbcxrwnvgz6z5cca",
                    "alt": "",
                    "aspectRatio": {
                      "height": 4000,
                      "width": 2250
                    }
                  }
                ],
                "$type": "app.bsky.embed.images#view"
              }
            ],
            "$type": "app.bsky.embed.record#viewRecord"
          },
          "$type": "app.bsky.embed.record#view"
        },
        "bookmarkCount": 0,
        "replyCount": 0,
        "repostCount": 0,
        "likeCount": 13,
        "quoteCount": 0,
        "indexedAt": "2026-05-15T15:53:49.864Z",
        "labels": []
      }
    },
    {
      "post": {
        "uri": "at://did:plc:qzhcasggusgn33u5jquasvsj/app.bsky.feed.post/3m5n4hkuzvs2j",
        "cid": "bafyreial5c7x4klhrzma33et3iwkg72wocdt25wa3pogeh2oej7b3qocky",
        "author": {
          "did": "did:plc:qzhcasggusgn33u5jquasvsj",
          "handle": "mask303.bsky.social",
          "displayName": "Masa Kawashima",
          "avatar": "https://cdn.bsky.app/img/avatar/plain/did:plc:qzhcasggusgn33u5jquasvsj/bafkreihh2ng2tqpuuo66xokfquck5ilqfjxguiq3gul5ssf2iiotml4l2m",
          "associated": {
            "activitySubscription": {
              "allowSubscriptions": "followers"
            }
          },
          "labels": [],
          "createdAt": "2024-10-19T14:19:10.909Z"
        },
        "record": {
          "$type": "app.bsky.feed.post",
          "createdAt": "2025-11-15T02:09:35.708Z",
          "embed": {
            "$type": "app.bsky.embed.video",
            "aspectRatio": {
              "height": 1080,
              "width": 1920
            },
            "video": {
              "$type": "blob",
              "ref": {
                "$link": "bafkreicwqqrokoc33mq4s7yisldh75adgcx3dh2a2mbbonidmqrvpy4tuu"
              },
              "mimeType": "video/mp4",
              "size": 8955670
            }
          },
          "facets": [
            {
              "features": [
                {
                  "$type": "app.bsky.richtext.facet#tag",
                  "tag": "Ingress"
                }
              ],
              "index": {
                "byteEnd": 38,
                "byteStart": 30
              }
            }
          ],
          "langs": [
            "en"
          ],
          "text": "Morning GoRuck ..! Great job! #Ingress"
        },
        "embed": {
          "cid": "bafkreicwqqrokoc33mq4s7yisldh75adgcx3dh2a2mbbonidmqrvpy4tuu",
          "playlist": "https://video.bsky.app/watch/did%3Aplc%3Aqzhcasggusgn33u5jquasvsj/bafkreicwqqrokoc33mq4s7yisldh75adgcx3dh2a2mbbonidmqrvpy4tuu/playlist.m3u8",
          "thumbnail": "https://video.bsky.app/watch/did%3Aplc%3Aqzhcasggusgn33u5jquasvsj/bafkreicwqqrokoc33mq4s7yisldh75adgcx3dh2a2mbbonidmqrvpy4tuu/thumbnail.jpg",
          "aspectRatio": {
            "height": 1080,
            "width": 1920
          },
          "$type": "app.bsky.embed.video#view"
        },
        "bookmarkCount": 0,
        "replyCount": 2,
        "repostCount": 3,
        "likeCount": 41,
        "quoteCount": 1,
        "indexedAt": "2025-11-15T02:09:36.861Z",
        "labels": []
      },
      "reason": {
        "by": {
          "did": "did:plc:agnrn37egagk4zpcl2p6tqp5",
          "handle": "ingress.com",
          "displayName": "Ingress",
          "avatar": "https://cdn.bsky.app/img/avatar/plain/did:plc:agnrn37egagk4zpcl2p6tqp5/bafkreic57jpxpxiswsiyg7j72m2j57l52cagkuridabak457rzxnijkaju",
          "associated": {
            "chat": {
              "allowIncoming": "all"
            },
            "activitySubscription": {
              "allowSubscriptions": "followers"
            }
          },
          "labels": [],
          "createdAt": "2025-07-10T00:26:35.633Z"
        },
        "uri": "at://did:plc:agnrn37egagk4zpcl2p6tqp5/app.bsky.feed.repost/3m5oolsb3au2x",
        "cid": "bafyreihk3chtuxtmq6uftrgd37ylsco2pw7jiwgza2fb6ig5kbl62ztama",
        "indexedAt": "2025-11-15T17:06:44.858Z",
        "$type": "app.bsky.feed.defs#reasonRepost"
      }
    },
    {
      "post": {
        "uri": "at://did:plc:agnrn37egagk4zpcl2p6tqp5/app.bsky.feed.post/3m47fhmwh6k2c",
        "cid": "bafyreiautgxeqe4hdxekv6jyghaizegi7vl2gawrxgykm6ll7fxocohk3a",
        "author": {
          "did": "did:plc:agnrn37egagk4zpcl2p6tqp5",
          "handle": "ingress.com",
          "displayName": "Ingress",
          "avatar": "https://cdn.bsky.app/img/avatar/plain/did:plc:agnrn37egagk4zpcl2p6tqp5/bafkreic57jpxpxiswsiyg7j72m2j57l52cagkuridabak457rzxnijkaju",
          "associated": {
            "chat": {
              "allowIncoming": "all"
            },
            "activitySubscription": {
              "allowSubscriptions": "followers"
            }
          },
          "labels": [],
          "createdAt": "2025-07-10T00:26:35.633Z"
        },
        "record": {
          "$type": "app.bsky.feed.post",
          "createdAt": "2025-10-27T21:48:13.562Z",
          "embed": {
            "$type": "app.bsky.embed.recordWithMedia",
            "media": {
              "$type": "app.bsky.embed.external",
              "external": {
                "description": "YouTube video by The She Gulls",
                "thumb": {
                  "$type": "blob",
                  "ref": {
                    "$link": "bafkreiccfm7uwvuaxyd24nggqylhbbtj2dnjb6aq5tyz7kpudcqf3izyrq"
                  },
                  "mimeType": "image/jpeg",
                  "size": 76123
                },
                "title": "Take Me Home, Country Roads except I lose all grasp on reality during the chorus",
                "uri": "https://youtu.be/gTcGr7wZ9lo?si=ZsLAiVz1sMc1iPbV"
              }
            },
            "record": {
              "$type": "app.bsky.embed.record",
              "record": {
                "cid": "bafyreibpduutng5jmz7rtokoexv4qkjeznjli6vqztl5oboe2uzizwajqu",
                "uri": "at://did:plc:tafgaiz3qqq6hjw3vv7fqmju/app.bsky.feed.post/3m46qcxdfwk2i"
              }
            }
          },
          "facets": [
            {
              "features": [
                {
                  "$type": "app.bsky.richtext.facet#link",
                  "uri": "https://youtu.be/gTcGr7wZ9lo?si=ZsLAiVz1sMc1iPbV"
                }
              ],
              "index": {
                "byteEnd": 24,
                "byteStart": 0
              }
            }
          ],
          "langs": [
            "en"
          ],
          "text": "youtu.be/gTcGr7wZ9lo?..."
        },
        "embed": {
          "media": {
            "external": {
              "uri": "https://youtu.be/gTcGr7wZ9lo?si=ZsLAiVz1sMc1iPbV",
              "title": "Take Me Home, Country Roads except I lose all grasp on reality during the chorus",
              "description": "YouTube video by The She Gulls",
              "thumb": "https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:agnrn37egagk4zpcl2p6tqp5/bafkreiccfm7uwvuaxyd24nggqylhbbtj2dnjb6aq5tyz7kpudcqf3izyrq"
            },
            "$type": "app.bsky.embed.external#view"
          },
          "record": {
            "record": {
              "uri": "at://did:plc:tafgaiz3qqq6hjw3vv7fqmju/app.bsky.feed.post/3m46qcxdfwk2i",
              "cid": "bafyreibpduutng5jmz7rtokoexv4qkjeznjli6vqztl5oboe2uzizwajqu",
              "author": {
                "did": "did:plc:tafgaiz3qqq6hjw3vv7fqmju",
                "handle": "wildandresistant.bsky.social",
                "displayName": "Wild and Resistant",
                "avatar": "https://cdn.bsky.app/img/avatar/plain/did:plc:tafgaiz3qqq6hjw3vv7fqmju/bafkreihbocujzyarffopy3zmaebofm4yt4q77h4uciuez25i7y26xbp3my",
                "associated": {
                  "activitySubscription": {
                    "allowSubscriptions": "followers"
                  }
                },
                "labels": [],
                "createdAt": "2025-10-13T15:31:19.874Z"
              },
              "value": {
                "$type": "app.bsky.feed.post",
                "createdAt": "2025-10-27T15:29:48.095Z",
                "embed": {
                  "$type": "app.bsky.embed.images",
                  "images": [
                    {
                      "alt": "",
                      "aspectRatio": {
                        "height": 1885,
                        "width": 2000
                      },
                      "image": {
                        "$type": "blob",
                        "ref": {
                          "$link": "bafkreihtcdyc7vj555bjpehmwy5nrcbmhji2ixc3dsyvsdstzyxd77g4gq"
                        },
                        "mimeType": "image/jpeg",
                        "size": 972806
                      }
                    },
                    {
                      "alt": "",
                      "aspectRatio": {
                        "height": 1125,
                        "width": 2000
                      },
                      "image": {
                        "$type": "blob",
                        "ref": {
                          "$link": "bafkreihcvzmzs5ce7ppfll6f6qt7oiotejl5urmget5jizac7dpunhl5ge"
                        },
                        "mimeType": "image/jpeg",
                        "size": 934253
                      }
                    },
                    {
                      "alt": "",
                      "aspectRatio": {
                        "height": 2000,
                        "width": 1883
                      },
                      "image": {
                        "$type": "blob",
                        "ref": {
                          "$link": "bafkreidctqfdoptbwptfvvtjyddddupecm3ro6migny5bm6c3fzacy3cqe"
                        },
                        "mimeType": "image/jpeg",
                        "size": 917445
                      }
                    },
                    {
                      "alt": "",
                      "aspectRatio": {
                        "height": 1125,
                        "width": 2000
                      },
                      "image": {
                        "$type": "blob",
                        "ref": {
                          "$link": "bafkreicbcynws2bev27sqoggx6d7pqptnnplrl2rgx55yka6mubcobg6su"
                        },
                        "mimeType": "image/jpeg",
                        "size": 989605
                      }
                    }
                  ]
                },
                "facets": [
                  {
                    "$type": "app.bsky.richtext.facet",
                    "features": [
                      {
                        "$type": "app.bsky.richtext.facet#mention",
                        "did": "did:plc:agnrn37egagk4zpcl2p6tqp5"
                      }
                    ],
                    "index": {
                      "byteEnd": 279,
                      "byteStart": 267
                    }
                  },
                  {
                    "$type": "app.bsky.richtext.facet",
                    "features": [
                      {
                        "$type": "app.bsky.richtext.facet#mention",
                        "did": "did:plc:g4z4cbfkeeygxwpuh6qsgzva"
                      }
                    ],
                    "index": {
                      "byteEnd": 302,
                      "byteStart": 280
                    }
                  }
                ],
                "langs": [
                  "en"
                ],
                "text": "When I say I play in Appalachia, I mean the ridgelines that roll from New York to Alabama. The portals here live in small towns, forests, and forgotten roads. It’s not about the fields it’s the journey through the quiet, stubborn mountains that keeps me playing.\n@ingress.com @brianrose.bsky.social"
              },
              "labels": [],
              "likeCount": 6,
              "replyCount": 1,
              "repostCount": 1,
              "quoteCount": 1,
              "indexedAt": "2025-10-27T15:30:05.674Z",
              "embeds": [
                {
                  "images": [
                    {
                      "thumb": "https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:tafgaiz3qqq6hjw3vv7fqmju/bafkreihtcdyc7vj555bjpehmwy5nrcbmhji2ixc3dsyvsdstzyxd77g4gq",
                      "fullsize": "https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:tafgaiz3qqq6hjw3vv7fqmju/bafkreihtcdyc7vj555bjpehmwy5nrcbmhji2ixc3dsyvsdstzyxd77g4gq",
                      "alt": "",
                      "aspectRatio": {
                        "height": 1885,
                        "width": 2000
                      }
                    },
                    {
                      "thumb": "https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:tafgaiz3qqq6hjw3vv7fqmju/bafkreihcvzmzs5ce7ppfll6f6qt7oiotejl5urmget5jizac7dpunhl5ge",
                      "fullsize": "https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:tafgaiz3qqq6hjw3vv7fqmju/bafkreihcvzmzs5ce7ppfll6f6qt7oiotejl5urmget5jizac7dpunhl5ge",
                      "alt": "",
                      "aspectRatio": {
                        "height": 1125,
                        "width": 2000
                      }
                    },
                    {
                      "thumb": "https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:tafgaiz3qqq6hjw3vv7fqmju/bafkreidctqfdoptbwptfvvtjyddddupecm3ro6migny5bm6c3fzacy3cqe",
                      "fullsize": "https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:tafgaiz3qqq6hjw3vv7fqmju/bafkreidctqfdoptbwptfvvtjyddddupecm3ro6migny5bm6c3fzacy3cqe",
                      "alt": "",
                      "aspectRatio": {
                        "height": 2000,
                        "width": 1883
                      }
                    },
                    {
                      "thumb": "https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:tafgaiz3qqq6hjw3vv7fqmju/bafkreicbcynws2bev27sqoggx6d7pqptnnplrl2rgx55yka6mubcobg6su",
                      "fullsize": "https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:tafgaiz3qqq6hjw3vv7fqmju/bafkreicbcynws2bev27sqoggx6d7pqptnnplrl2rgx55yka6mubcobg6su",
                      "alt": "",
                      "aspectRatio": {
                        "height": 1125,
                        "width": 2000
                      }
                    }
                  ],
                  "$type": "app.bsky.embed.images#view"
                }
              ],
              "$type": "app.bsky.embed.record#viewRecord"
            }
          },
          "$type": "app.bsky.embed.recordWithMedia#view"
        },
        "bookmarkCount": 0,
        "replyCount": 0,
        "repostCount": 0,
        "likeCount": 10,
        "quoteCount": 0,
        "indexedAt": "2025-10-27T21:48:16.062Z",
        "labels": []
      }
    },
    {
      "post": {
        "uri": "at://did:plc:agnrn37egagk4zpcl2p6tqp5/app.bsky.feed.post/3moyg3mwwyk22",
        "cid": "bafyreicbpdxyroi3aoi23nb7wlt6e3ukys7syxqs7pos7detggmzqah24m",
        "author": {
          "did": "did:plc:agnrn37egagk4zpcl2p6tqp5",
          "handle": "ingress.com",
          "displayName": "Ingress",
          "avatar": "https://cdn.bsky.app/img/avatar/plain/did:plc:agnrn37egagk4zpcl2p6tqp5/bafkreic57jpxpxiswsiyg7j72m2j57l52cagkuridabak457rzxnijkaju",
          "associated": {
            "chat": {
              "allowIncoming": "all"
            },
            "activitySubscription": {
              "allowSubscriptions": "followers"
            }
          },
          "labels": [],
          "createdAt": "2025-07-10T00:26:35.633Z"
        },
        "record": {
          "$type": "app.bsky.feed.post",
          "createdAt": "2026-06-23T22:09:27.424Z",
          "embed": {
            "$type": "app.bsky.embed.images",
            "images": [
              {
                "alt": "Ingress Bounty Pass screenshot showing 4 additional bounties per day with +10 Orion Tokens per bounty",
                "aspectRatio": {
                  "height": 2556,
                  "width": 1179
                },
                "image": {
                  "$type": "blob",
                  "ref": {
                    "$link": "bafkreibb7paubrzfkoygxt5yj3abqytyszpmei7vseogh277d36eawfhzy"
                  },
                  "mimeType": "image/jpeg",
                  "size": 985089
                }
              }
            ]
          },
          "facets": [
            {
              "features": [
                {
                  "$type": "app.bsky.richtext.facet#tag",
                  "tag": "IngressOrion"
                }
              ],
              "index": {
                "byteEnd": 141,
                "byteStart": 128
              }
            }
          ],
          "langs": [
            "en"
          ],
          "text": "We added the 7-Day Bounty Pass to the in-game Store for any Agents seeking additional Orion Tokens before the end of the month. #IngressOrion"
        },
        "embed": {
          "images": [
            {
              "thumb": "https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:agnrn37egagk4zpcl2p6tqp5/bafkreibb7paubrzfkoygxt5yj3abqytyszpmei7vseogh277d36eawfhzy",
              "fullsize": "https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:agnrn37egagk4zpcl2p6tqp5/bafkreibb7paubrzfkoygxt5yj3abqytyszpmei7vseogh277d36eawfhzy",
              "alt": "Ingress Bounty Pass screenshot showing 4 additional bounties per day with +10 Orion Tokens per bounty",
              "aspectRatio": {
                "height": 2556,
                "width": 1179
              }
            }
          ],
          "$type": "app.bsky.embed.images#view"
        },
        "bookmarkCount": 0,
        "replyCount": 3,
        "repostCount": 2,
        "likeCount": 12,
        "quoteCount": 0,
        "indexedAt": "2026-06-23T22:09:29.164Z",
        "labels": []
      }
    },
    {
      "post": {
        "uri": "at://did:plc:agnrn37egagk4zpcl2p6tqp5/app.bsky.feed.post/3mnxcoiimjs2w",
        "cid": "bafyreigwtp5czuhuxjoxjpugeqbh546sqdaur4himus2pc4kftmdvaw7jq",
        "author": {
          "did": "did:plc:agnrn37egagk4zpcl2p6tqp5",
          "handle": "ingress.com",
          "displayName": "Ingress",
          "avatar": "https://cdn.bsky.app/img/avatar/plain/did:plc:agnrn37egagk4zpcl2p6tqp5/bafkreic57jpxpxiswsiyg7j72m2j57l52cagkuridabak457rzxnijkaju",
          "associated": {
            "chat": {
              "allowIncoming": "all"
            },
            "activitySubscription": {
              "allowSubscriptions": "followers"
            }
          },
          "labels": [],
          "createdAt": "2025-07-10T00:26:35.633Z"
        },
        "record": {
          "$type": "app.bsky.feed.post",
          "createdAt": "2026-06-10T18:10:33.963Z",
          "langs": [
            "en"
          ],
          "text": "We extended Nemesis Redux: Umbra and Nemesis Redux: Courier premium campaign end times to Mon Jun 15 18:00 UTC. Agents who previously purchased these campaigns but did not fully complete them should see them in the Ingress Scanner app now (you may need to restart the app)."
        },
        "bookmarkCount": 0,
        "replyCount": 2,
        "repostCount": 3,
        "likeCount": 9,
        "quoteCount": 0,
        "indexedAt": "2026-06-10T18:10:34.271Z",
        "labels": []
      }
    },
    {
      "post": {
        "uri": "at://did:plc:agnrn37egagk4zpcl2p6tqp5/app.bsky.feed.post/3mnlgyavj222p",
        "cid": "bafyreiaehp5lbjaziikxmwi6qvml65ovpozdm6q5nkp3kfnej4y5wgh6la",
        "author": {
          "did": "did:plc:agnrn37egagk4zpcl2p6tqp5",
          "handle": "ingress.com",
          "displayName": "Ingress",
          "avatar": "https://cdn.bsky.app/img/avatar/plain/did:plc:agnrn37egagk4zpcl2p6tqp5/bafkreic57jpxpxiswsiyg7j72m2j57l52cagkuridabak457rzxnijkaju",
          "associated": {
            "chat": {
              "allowIncoming": "all"
            },
            "activitySubscription": {
              "allowSubscriptions": "followers"
            }
          },
          "labels": [],
          "createdAt": "2025-07-10T00:26:35.633Z"
        },
        "record": {
          "$type": "app.bsky.feed.post",
          "createdAt": "2026-06-06T00:55:39.649Z",
          "langs": [
            "en"
          ],
          "reply": {
            "parent": {
              "cid": "bafyreig45ucjjnxzfuoqvkd5vrucsj3jjh2i63kqr6gvhdyxecigw7n3qu",
              "uri": "at://did:plc:agnrn37egagk4zpcl2p6tqp5/app.bsky.feed.post/3mnlgxuqwhs2p"
            },
            "root": {
              "cid": "bafyreiaf4on4addaaczg5fqdm55x4djl35yoqmpqh2ubkeeag6jknkvrz4",
              "uri": "at://did:plc:agnrn37egagk4zpcl2p6tqp5/app.bsky.feed.post/3mnlgx4oh722p"
            }
          },
          "text": "We are also investigating how to make good on the Nemesis Redux: Umbra and Nemesis Redux: Courier premium campaigns for Agents who had previously purchased them. We will share an update on the Nemesis Redux premium campaigns next week after we have investigated further. Thank you for your patience."
        },
        "bookmarkCount": 0,
        "replyCount": 0,
        "repostCount": 0,
        "likeCount": 11,
        "quoteCount": 0,
        "indexedAt": "2026-06-06T00:55:39.869Z",
        "labels": []
      },
      "reply": {
        "root": {
          "uri": "at://did:plc:agnrn37egagk4zpcl2p6tqp5/app.bsky.feed.post/3mnlgx4oh722p",
          "cid": "bafyreiaf4on4addaaczg5fqdm55x4djl35yoqmpqh2ubkeeag6jknkvrz4",
          "author": {
            "did": "did:plc:agnrn37egagk4zpcl2p6tqp5",
            "handle": "ingress.com",
            "displayName": "Ingress",
            "avatar": "https://cdn.bsky.app/img/avatar/plain/did:plc:agnrn37egagk4zpcl2p6tqp5/bafkreic57jpxpxiswsiyg7j72m2j57l52cagkuridabak457rzxnijkaju",
            "associated": {
              "chat": {
                "allowIncoming": "all"
              },
              "activitySubscription": {
                "allowSubscriptions": "followers"
              }
            },
            "labels": [],
            "createdAt": "2025-07-10T00:26:35.633Z"
          },
          "record": {
            "$type": "app.bsky.feed.post",
            "createdAt": "2026-06-06T00:55:01.668Z",
            "langs": [
              "en"
            ],
            "text": "We are currently working on fixes for the Dark Star 2026 premium campaign, and we will extend both the Dark Star 2026 premium campaign as well as the Summer Solstice 2026 free campaign end date/time by +1 week, to Mon Jun 29 18:00 UTC."
          },
          "bookmarkCount": 0,
          "replyCount": 1,
          "repostCount": 3,
          "likeCount": 18,
          "quoteCount": 0,
          "indexedAt": "2026-06-06T00:55:01.964Z",
          "labels": [],
          "$type": "app.bsky.feed.defs#postView"
        },
        "parent": {
          "uri": "at://did:plc:agnrn37egagk4zpcl2p6tqp5/app.bsky.feed.post/3mnlgxuqwhs2p",
          "cid": "bafyreig45ucjjnxzfuoqvkd5vrucsj3jjh2i63kqr6gvhdyxecigw7n3qu",
          "author": {
            "did": "did:plc:agnrn37egagk4zpcl2p6tqp5",
            "handle": "ingress.com",
            "displayName": "Ingress",
            "avatar": "https://cdn.bsky.app/img/avatar/plain/did:plc:agnrn37egagk4zpcl2p6tqp5/bafkreic57jpxpxiswsiyg7j72m2j57l52cagkuridabak457rzxnijkaju",
            "associated": {
              "chat": {
                "allowIncoming": "all"
              },
              "activitySubscription": {
                "allowSubscriptions": "followers"
              }
            },
            "labels": [],
            "createdAt": "2025-07-10T00:26:35.633Z"
          },
          "record": {
            "$type": "app.bsky.feed.post",
            "createdAt": "2026-06-06T00:55:26.916Z",
            "langs": [
              "en"
            ],
            "reply": {
              "parent": {
                "cid": "bafyreiaf4on4addaaczg5fqdm55x4djl35yoqmpqh2ubkeeag6jknkvrz4",
                "uri": "at://did:plc:agnrn37egagk4zpcl2p6tqp5/app.bsky.feed.post/3mnlgx4oh722p"
              },
              "root": {
                "cid": "bafyreiaf4on4addaaczg5fqdm55x4djl35yoqmpqh2ubkeeag6jknkvrz4",
                "uri": "at://did:plc:agnrn37egagk4zpcl2p6tqp5/app.bsky.feed.post/3mnlgx4oh722p"
              }
            },
            "text": "We have identified issues that caused the Nemesis Redux: Umbra and Nemesis Redux: Courier premium campaigns to end 6 hours earlier than intended, and has caused the Dark Star 2026 premium campaign to disappear from the Dispatch CAMPAIGN tab."
          },
          "bookmarkCount": 0,
          "replyCount": 1,
          "repostCount": 0,
          "likeCount": 10,
          "quoteCount": 0,
          "indexedAt": "2026-06-06T00:55:27.172Z",
          "labels": [],
          "$type": "app.bsky.feed.defs#postView"
        },
        "grandparentAuthor": {
          "did": "did:plc:agnrn37egagk4zpcl2p6tqp5",
          "handle": "ingress.com",
          "displayName": "Ingress",
          "avatar": "https://cdn.bsky.app/img/avatar/plain/did:plc:agnrn37egagk4zpcl2p6tqp5/bafkreic57jpxpxiswsiyg7j72m2j57l52cagkuridabak457rzxnijkaju",
          "associated": {
            "chat": {
              "allowIncoming": "all"
            },
            "activitySubscription": {
              "allowSubscriptions": "followers"
            }
          },
          "labels": [],
          "createdAt": "2025-07-10T00:26:35.633Z"
        }
      }
    }
  ]
} as unknown as {
  capturedFrom: string;
  note: string;
  items: AppBskyFeedDefs.FeedViewPost[];
};

export const capturedFrom = fixture.capturedFrom;
export const feedItems = fixture.items;
