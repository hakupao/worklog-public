package antigravity

import (
	"errors"
	"fmt"
)

// A minimal protobuf wire-format reader. Antigravity stores its steps as protobuf blobs with no
// published schema, so fields are addressed by number paths (PLAN §2), never through generated code.

var errTruncated = errors.New("protobuf: truncated")

// field is one decoded field: a varint (typ 0) in v, or the bytes of a fixed64 (1), length-delimited
// (2) or fixed32 (5) value in b.
type field struct {
	num int
	typ int
	v   uint64
	b   []byte
}

func varint(b []byte, i int) (uint64, int, error) {
	var x uint64
	for shift := uint(0); shift < 64; shift += 7 {
		if i >= len(b) {
			return 0, 0, errTruncated
		}
		c := b[i]
		i++
		x |= uint64(c&0x7f) << shift
		if c < 0x80 {
			return x, i, nil
		}
	}
	return 0, 0, errors.New("protobuf: varint overflows 64 bits")
}

// fields decodes one message level. Every length is bounds-checked; groups (wire types 3 and 4) and
// unknown wire types are an error, as is a field number of 0.
func fields(b []byte) ([]field, error) {
	var out []field
	for i := 0; i < len(b); {
		key, next, err := varint(b, i)
		if err != nil {
			return nil, err
		}
		i = next
		f := field{num: int(key >> 3), typ: int(key & 7)}
		if f.num == 0 {
			return nil, errors.New("protobuf: field number 0")
		}
		switch f.typ {
		case 0:
			if f.v, i, err = varint(b, i); err != nil {
				return nil, err
			}
		case 1, 5:
			n := 8
			if f.typ == 5 {
				n = 4
			}
			if len(b)-i < n {
				return nil, errTruncated
			}
			f.b, i = b[i:i+n], i+n
		case 2:
			n, next, err := varint(b, i)
			if err != nil {
				return nil, err
			}
			i = next
			if n > uint64(len(b)-i) {
				return nil, errTruncated
			}
			f.b, i = b[i:i+int(n)], i+int(n)
		default:
			return nil, fmt.Errorf("protobuf: wire type %d", f.typ)
		}
		out = append(out, f)
	}
	return out, nil
}

// all is every length-delimited value at path, each level but the last read as a message. A level
// that does not decode as a message is an error: the blob is not what PLAN §2 describes.
func all(b []byte, path ...int) ([][]byte, error) {
	cur := [][]byte{b}
	for _, num := range path {
		var next [][]byte
		for _, c := range cur {
			fs, err := fields(c)
			if err != nil {
				return nil, err
			}
			for _, f := range fs {
				if f.num == num && f.typ == 2 {
					next = append(next, f.b)
				}
			}
		}
		cur = next
	}
	return cur, nil
}

// first is the first length-delimited value at path; ok false when there is none.
func first(b []byte, path ...int) ([]byte, bool, error) {
	vs, err := all(b, path...)
	if err != nil || len(vs) == 0 {
		return nil, false, err
	}
	return vs[0], true, nil
}

// varints is the varint fields of message b by number (the last one wins).
func varints(b []byte) (map[int]uint64, error) {
	fs, err := fields(b)
	if err != nil {
		return nil, err
	}
	out := map[int]uint64{}
	for _, f := range fs {
		if f.typ == 0 {
			out[f.num] = f.v
		}
	}
	return out, nil
}
