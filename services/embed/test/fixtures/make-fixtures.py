#!/usr/bin/env python3
"""Writes the two tiny models the tests of tm8-embed run against.

They are real ONNX graphs with a real WordPiece tokenizer, small enough to
commit (a few kilobytes each), so the tests exercise the same path a full model
takes: tokenizer, padding, ONNX Runtime, pooling, scoring.

  tiny-embed   token embedding lookup, masked; mean-pooled by the host.
               Words that mean the same share an axis, so their texts are near.
  tiny-rerank  one weight per token, summed: a passage that holds the word
               "relevant" scores high, one that holds "unrelated" scores low.

Run with the onnx package installed:  python3 make-fixtures.py
The output is deterministic; the files are committed.
"""
import json
import os

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

HERE = os.path.dirname(os.path.abspath(__file__))
DIMS = 8

SPECIAL = ["[PAD]", "[UNK]", "[CLS]", "[SEP]"]
# word -> axis it adds weight to
CONCEPTS = {
    "car": 0, "vehicle": 0, "automobile": 0,
    "price": 1, "cost": 1, "fee": 1,
    "slow": 2, "sluggish": 2, "lag": 2,
    "login": 3, "password": 3, "signin": 3,
    "billing": 4, "invoice": 4, "payment": 4,
    "cat": 5, "dog": 5,
    "garden": 6, "flower": 6,
    "relevant": 7, "unrelated": 7,
}
FILLER = ["the", "a", "is", "of", "and", "for", "query", "passage", ":", "##s", "##ing"]
VOCAB = SPECIAL + list(CONCEPTS) + FILLER
RERANK_WEIGHT = {"relevant": 3.0, "unrelated": -3.0, "car": 0.5, "price": 0.5}


def tokenizer_json():
    index = {token: i for i, token in enumerate(VOCAB)}
    return {
        "version": "1.0",
        "truncation": None,
        "padding": None,
        "added_tokens": [
            {"id": index[t], "content": t, "single_word": False, "lstrip": False, "rstrip": False,
             "normalized": False, "special": True}
            for t in SPECIAL
        ],
        "normalizer": {"type": "BertNormalizer", "clean_text": True, "handle_chinese_chars": True,
                       "strip_accents": None, "lowercase": True},
        "pre_tokenizer": {"type": "BertPreTokenizer"},
        "post_processor": {
            "type": "TemplateProcessing",
            "single": [
                {"SpecialToken": {"id": "[CLS]", "type_id": 0}},
                {"Sequence": {"id": "A", "type_id": 0}},
                {"SpecialToken": {"id": "[SEP]", "type_id": 0}},
            ],
            "pair": [
                {"SpecialToken": {"id": "[CLS]", "type_id": 0}},
                {"Sequence": {"id": "A", "type_id": 0}},
                {"SpecialToken": {"id": "[SEP]", "type_id": 0}},
                {"Sequence": {"id": "B", "type_id": 1}},
                {"SpecialToken": {"id": "[SEP]", "type_id": 1}},
            ],
            "special_tokens": {
                "[CLS]": {"id": "[CLS]", "ids": [index["[CLS]"]], "tokens": ["[CLS]"]},
                "[SEP]": {"id": "[SEP]", "ids": [index["[SEP]"]], "tokens": ["[SEP]"]},
            },
        },
        "decoder": {"type": "WordPiece", "prefix": "##", "cleanup": True},
        "model": {"type": "WordPiece", "unk_token": "[UNK]", "continuing_subword_prefix": "##",
                  "max_input_chars_per_word": 100, "vocab": index},
    }


TOKENIZER_CONFIG = {
    "tokenizer_class": "BertTokenizer", "do_lower_case": True, "model_max_length": 512,
    "cls_token": "[CLS]", "sep_token": "[SEP]", "pad_token": "[PAD]", "unk_token": "[UNK]",
}


def inputs():
    shape = ["batch", "sequence"]
    return [helper.make_tensor_value_info(name, TensorProto.INT64, shape)
            for name in ("input_ids", "attention_mask", "token_type_ids")]


def masked_lookup(table_name, out_name):
    """out = (table[input_ids] + types[token_type_ids]) * mask[..., None]"""
    return [
        helper.make_node("Gather", [table_name, "input_ids"], ["tok"]),
        helper.make_node("Gather", ["types", "token_type_ids"], ["typ"]),
        helper.make_node("Add", ["tok", "typ"], ["sum"]),
        helper.make_node("Cast", ["attention_mask"], ["maskf"], to=TensorProto.FLOAT),
        helper.make_node("Unsqueeze", ["maskf", "last_axis"], ["mask3"]),
        helper.make_node("Mul", ["sum", "mask3"], [out_name]),
    ]


def save(model, directory):
    model.ir_version = 8
    onnx.checker.check_model(model)
    os.makedirs(os.path.join(directory, "onnx"), exist_ok=True)
    with open(os.path.join(directory, "onnx", "model.onnx"), "wb") as handle:
        handle.write(model.SerializeToString(deterministic=True))
    with open(os.path.join(directory, "tokenizer.json"), "w") as handle:
        json.dump(tokenizer_json(), handle, indent=1, sort_keys=True)
        handle.write("\n")
    with open(os.path.join(directory, "tokenizer_config.json"), "w") as handle:
        json.dump(TOKENIZER_CONFIG, handle, indent=1, sort_keys=True)
        handle.write("\n")


def embed_model():
    table = np.zeros((len(VOCAB), DIMS), dtype=np.float32)
    for word, axis in CONCEPTS.items():
        table[VOCAB.index(word), axis] = 1.0
    types = np.zeros((2, DIMS), dtype=np.float32)
    graph = helper.make_graph(
        masked_lookup("table", "last_hidden_state"),
        "tiny_embed",
        inputs(),
        [helper.make_tensor_value_info("last_hidden_state", TensorProto.FLOAT, ["batch", "sequence", DIMS])],
        [numpy_helper.from_array(table, "table"), numpy_helper.from_array(types, "types"),
         numpy_helper.from_array(np.array([-1], dtype=np.int64), "last_axis")],
    )
    return helper.make_model(graph, opset_imports=[helper.make_opsetid("", 13)], producer_name="tm8-embed-fixture")


def rerank_model():
    table = np.zeros((len(VOCAB), 1), dtype=np.float32)
    for word, weight in RERANK_WEIGHT.items():
        table[VOCAB.index(word), 0] = weight
    types = np.zeros((2, 1), dtype=np.float32)
    nodes = masked_lookup("table", "weighted") + [
        helper.make_node("ReduceSum", ["weighted", "sequence_axis"], ["logits"], keepdims=0),
    ]
    graph = helper.make_graph(
        nodes,
        "tiny_rerank",
        inputs(),
        [helper.make_tensor_value_info("logits", TensorProto.FLOAT, ["batch", 1])],
        [numpy_helper.from_array(table, "table"), numpy_helper.from_array(types, "types"),
         numpy_helper.from_array(np.array([-1], dtype=np.int64), "last_axis"),
         numpy_helper.from_array(np.array([1], dtype=np.int64), "sequence_axis")],
    )
    return helper.make_model(graph, opset_imports=[helper.make_opsetid("", 13)], producer_name="tm8-embed-fixture")


if __name__ == "__main__":
    save(embed_model(), os.path.join(HERE, "tiny-embed"))
    save(rerank_model(), os.path.join(HERE, "tiny-rerank"))
    print("wrote tiny-embed and tiny-rerank")
