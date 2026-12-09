awk '
/function noise/ {
    skip = 1;
}
/return prng.next\(\); \/\/ simple white noise/ {
    if (skip == 1) {
        getline;
        skip = 0;
        next;
    }
}
{
    if (skip == 0) print $0;
}
' src/core/proceduralMaps.ts > tmp.ts && mv tmp.ts src/core/proceduralMaps.ts
